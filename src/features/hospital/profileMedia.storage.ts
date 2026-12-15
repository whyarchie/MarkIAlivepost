import { randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { DefaultAzureCredential } from "@azure/identity";
import {
  BlobSASPermissions,
  BlobServiceClient,
  SASProtocol,
  StorageSharedKeyCredential,
  type BlobGenerateSasUrlOptions,
  type BlockBlobClient,
} from "@azure/storage-blob";
import { AppError } from "../../utils/AppError";
import {
  BLOG_IMAGE_MIME_SET,
  matchesBlogImageSignature,
} from "../blog/blog.storage";

export const PROFILE_MEDIA_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export const PROFILE_MEDIA_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
] as const;

export type ProfileMediaStorageProvider = "s3" | "azure-blob";
export type ProfileMediaScopeValue =
  | "DOCTOR_AVATAR"
  | "HOSPITAL_LOGO"
  | "HOSPITAL_GALLERY";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

const SCOPE_PREFIX: Record<ProfileMediaScopeValue, string> = {
  DOCTOR_AVATAR: "doctor-avatars",
  HOSPITAL_LOGO: "hospital-logos",
  HOSPITAL_GALLERY: "hospital-gallery",
};

const AZURE_BLOB_KEY_PREFIX = "azure-blob:";
const MAX_SIGNED_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
const AZURE_SAS_CLOCK_SKEW_SECONDS = 5 * 60;
const MAX_AZURE_SAS_TTL_SECONDS =
  MAX_SIGNED_URL_TTL_SECONDS - AZURE_SAS_CLOCK_SKEW_SECONDS;

function readPositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readSignedUrlTtl(
  value: string | undefined,
  fallback: number,
  maximum = MAX_SIGNED_URL_TTL_SECONDS,
): number {
  return Math.min(readPositiveInteger(value, fallback), maximum);
}

export function resolveProfileMediaStorageProvider(
  value = process.env.PROFILE_MEDIA_STORAGE_PROVIDER ??
    process.env.CHAT_STORAGE_PROVIDER,
): ProfileMediaStorageProvider {
  const normalized = (value || "azure-blob").trim().toLowerCase();
  if (normalized === "s3") return "s3";
  if (
    normalized === "blob" ||
    normalized === "azure" ||
    normalized === "azure-blob" ||
    normalized === "azure_blob"
  ) {
    return "azure-blob";
  }
  throw new AppError(
    "PROFILE_MEDIA_STORAGE_PROVIDER must be either azure-blob or s3",
    503,
  );
}

export function resolveProfileMediaStorageLocation(storageKey: string): {
  provider: ProfileMediaStorageProvider;
  objectKey: string;
} {
  if (storageKey.startsWith(AZURE_BLOB_KEY_PREFIX)) {
    return {
      provider: "azure-blob",
      objectKey: storageKey.slice(AZURE_BLOB_KEY_PREFIX.length),
    };
  }
  return { provider: "s3", objectKey: storageKey };
}

type S3StorageConfig = {
  client: S3Client;
  bucket: string;
  uploadUrlTtlSeconds: number;
  downloadUrlTtlSeconds: number;
};

type AzureStorageConfig = {
  serviceClient: BlobServiceClient;
  containerName: string;
  authMode: "shared-key" | "identity";
  protocol: SASProtocol;
  uploadUrlTtlSeconds: number;
  downloadUrlTtlSeconds: number;
};

let cachedS3Config: S3StorageConfig | undefined;
let cachedAzureConfig: AzureStorageConfig | undefined;

function s3StorageConfig(): S3StorageConfig {
  if (cachedS3Config) return cachedS3Config;

  const bucket =
    process.env.PROFILE_MEDIA_S3_BUCKET ||
    process.env.BLOG_S3_BUCKET ||
    process.env.CHAT_S3_BUCKET;
  const accessKeyId =
    process.env.PROFILE_MEDIA_S3_ACCESS_KEY_ID ||
    process.env.BLOG_S3_ACCESS_KEY_ID ||
    process.env.CHAT_S3_ACCESS_KEY_ID;
  const secretAccessKey =
    process.env.PROFILE_MEDIA_S3_SECRET_ACCESS_KEY ||
    process.env.BLOG_S3_SECRET_ACCESS_KEY ||
    process.env.CHAT_S3_SECRET_ACCESS_KEY;

  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw new AppError("S3 profile media storage is not configured", 503);
  }

  cachedS3Config = {
    bucket,
    uploadUrlTtlSeconds: readSignedUrlTtl(
      process.env.CHAT_STORAGE_UPLOAD_URL_TTL_SECONDS,
      900,
    ),
    downloadUrlTtlSeconds: readSignedUrlTtl(
      process.env.CHAT_STORAGE_DOWNLOAD_URL_TTL_SECONDS,
      900,
    ),
    client: new S3Client({
      region: process.env.CHAT_S3_REGION || "auto",
      endpoint: process.env.CHAT_S3_ENDPOINT || undefined,
      forcePathStyle: process.env.CHAT_S3_FORCE_PATH_STYLE === "true",
      credentials: { accessKeyId, secretAccessKey },
    }),
  };

  return cachedS3Config;
}

function azureStorageConfig(): AzureStorageConfig {
  if (cachedAzureConfig) return cachedAzureConfig;

  const containerName =
    process.env.PROFILE_MEDIA_AZURE_STORAGE_CONTAINER ||
    process.env.BLOG_AZURE_STORAGE_CONTAINER ||
    process.env.CHAT_AZURE_STORAGE_CONTAINER ||
    process.env.AZURE_STORAGE_BLOB_CONTAINER_NAME;
  const connectionString =
    process.env.CHAT_AZURE_STORAGE_CONNECTION_STRING ||
    process.env.AZURE_STORAGE_CONNECTION_STRING;
  const accountName =
    process.env.CHAT_AZURE_STORAGE_ACCOUNT_NAME ||
    process.env.AZURE_STORAGE_ACCOUNT_NAME;
  const accountKey =
    process.env.CHAT_AZURE_STORAGE_ACCOUNT_KEY ||
    process.env.AZURE_STORAGE_ACCOUNT_KEY;

  if (!containerName) {
    throw new AppError(
      "Azure Blob profile media storage is not configured: container is missing",
      503,
    );
  }

  const hasSharedKey = Boolean(connectionString || (accountName && accountKey));
  const rawAuthMode = (
    process.env.CHAT_AZURE_STORAGE_AUTH_MODE ||
    (hasSharedKey ? "shared-key" : "identity")
  )
    .trim()
    .toLowerCase();

  const authMode: "shared-key" | "identity" =
    rawAuthMode === "identity" ||
    rawAuthMode === "entra" ||
    rawAuthMode === "managed-identity" ||
    rawAuthMode === "managed_identity"
      ? "identity"
      : "shared-key";

  let serviceClient: BlobServiceClient;
  if (authMode === "shared-key") {
    if (connectionString) {
      serviceClient = BlobServiceClient.fromConnectionString(connectionString);
    } else if (accountName && accountKey) {
      const endpoint = (
        process.env.CHAT_AZURE_STORAGE_ENDPOINT ||
        process.env.AZURE_STORAGE_BLOB_ENDPOINT ||
        `https://${accountName}.blob.core.windows.net`
      ).replace(/\/+$/, "");
      serviceClient = new BlobServiceClient(
        endpoint,
        new StorageSharedKeyCredential(accountName, accountKey),
      );
    } else {
      throw new AppError(
        "Azure Blob shared-key authentication is not configured",
        503,
      );
    }
  } else {
    if (!accountName) {
      throw new AppError(
        "Azure Blob identity authentication requires an account name",
        503,
      );
    }
    const endpoint = (
      process.env.CHAT_AZURE_STORAGE_ENDPOINT ||
      process.env.AZURE_STORAGE_BLOB_ENDPOINT ||
      `https://${accountName}.blob.core.windows.net`
    ).replace(/\/+$/, "");
    serviceClient = new BlobServiceClient(endpoint, new DefaultAzureCredential());
  }

  cachedAzureConfig = {
    serviceClient,
    containerName,
    authMode,
    protocol:
      process.env.CHAT_AZURE_STORAGE_ALLOW_HTTP === "true"
        ? SASProtocol.HttpsAndHttp
        : SASProtocol.Https,
    uploadUrlTtlSeconds: readSignedUrlTtl(
      process.env.CHAT_STORAGE_UPLOAD_URL_TTL_SECONDS,
      900,
      MAX_AZURE_SAS_TTL_SECONDS,
    ),
    downloadUrlTtlSeconds: readSignedUrlTtl(
      process.env.CHAT_STORAGE_DOWNLOAD_URL_TTL_SECONDS,
      900,
      MAX_AZURE_SAS_TTL_SECONDS,
    ),
  };

  return cachedAzureConfig;
}

function azureBlobClient(config: AzureStorageConfig, objectKey: string) {
  return config.serviceClient
    .getContainerClient(config.containerName)
    .getBlockBlobClient(objectKey);
}

function azureSasWindow(ttlSeconds: number) {
  const now = Date.now();
  return {
    startsOn: new Date(now - AZURE_SAS_CLOCK_SKEW_SECONDS * 1000),
    expiresOn: new Date(now + ttlSeconds * 1000),
  };
}

async function generateAzureSasUrl(
  config: AzureStorageConfig,
  client: BlockBlobClient,
  options: BlobGenerateSasUrlOptions & { startsOn: Date; expiresOn: Date },
) {
  try {
    if (config.authMode === "shared-key") {
      return await client.generateSasUrl(options);
    }
    const delegationKey = await config.serviceClient.getUserDelegationKey(
      options.startsOn,
      options.expiresOn,
    );
    return await client.generateUserDelegationSasUrl(options, delegationKey);
  } catch {
    throw new AppError("Azure Blob authentication failed", 503);
  }
}

export function createProfileMediaIdentity(
  scope: ProfileMediaScopeValue,
  mimeType: string,
  provider = resolveProfileMediaStorageProvider(),
): { id: string; storageKey: string } {
  const id = randomUUID();
  const extension = EXTENSIONS[mimeType];
  if (!extension) throw new AppError("Unsupported image type", 400);

  const objectKey = `${SCOPE_PREFIX[scope]}/${id}${extension}`;
  const storageKey =
    provider === "azure-blob"
      ? `${AZURE_BLOB_KEY_PREFIX}${objectKey}`
      : objectKey;

  return { id, storageKey };
}

export async function uploadProfileMediaBuffer(input: {
  storageKey: string;
  mimeType: string;
  buffer: Buffer;
}) {
  const location = resolveProfileMediaStorageLocation(input.storageKey);

  if (location.provider === "azure-blob") {
    const config = azureStorageConfig();
    const client = azureBlobClient(config, location.objectKey);
    await client.uploadData(input.buffer, {
      blobHTTPHeaders: {
        blobContentType: input.mimeType,
      },
    });
    return;
  }

  const config = s3StorageConfig();
  await config.client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: location.objectKey,
      Body: input.buffer,
      ContentType: input.mimeType,
      ContentLength: input.buffer.length,
    }),
  );
}

export async function createProfileMediaPresignedUpload(input: {
  storageKey: string;
  mimeType: string;
  byteSize: number;
}) {
  const location = resolveProfileMediaStorageLocation(input.storageKey);

  if (location.provider === "azure-blob") {
    const config = azureStorageConfig();
    const client = azureBlobClient(config, location.objectKey);
    const uploadUrl = await generateAzureSasUrl(config, client, {
      ...azureSasWindow(config.uploadUrlTtlSeconds),
      permissions: BlobSASPermissions.parse("c"),
      protocol: config.protocol,
    });
    const serviceVersion = new URL(uploadUrl).searchParams.get("sv");
    return {
      uploadUrl,
      expiresInSeconds: config.uploadUrlTtlSeconds,
      requiredHeaders: {
        "Content-Type": input.mimeType,
        "x-ms-blob-type": "BlockBlob",
        ...(serviceVersion ? { "x-ms-version": serviceVersion } : {}),
      },
    };
  }

  const config = s3StorageConfig();
  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: location.objectKey,
    ContentType: input.mimeType,
    ContentLength: input.byteSize,
  });
  const uploadUrl = await getSignedUrl(config.client, command, {
    expiresIn: config.uploadUrlTtlSeconds,
  });
  return {
    uploadUrl,
    expiresInSeconds: config.uploadUrlTtlSeconds,
    requiredHeaders: { "Content-Type": input.mimeType },
  };
}

function uploadedObjectMatches(input: {
  expectedMimeType: string;
  expectedByteSize: number;
  actualMimeType: string | undefined;
  actualByteSize: number | undefined;
}) {
  const actualMimeType = input.actualMimeType?.split(";", 1)[0]?.trim();
  return (
    input.actualByteSize === input.expectedByteSize &&
    actualMimeType === input.expectedMimeType &&
    BLOG_IMAGE_MIME_SET.has(actualMimeType || "") &&
    (input.actualByteSize ?? 0) <= PROFILE_MEDIA_MAX_BYTES
  );
}

export async function verifyProfileMediaUploadedObject(input: {
  storageKey: string;
  expectedMimeType: string;
  expectedByteSize: number;
}) {
  const location = resolveProfileMediaStorageLocation(input.storageKey);

  if (location.provider === "azure-blob") {
    const config = azureStorageConfig();
    const client = azureBlobClient(config, location.objectKey);
    let props;
    try {
      props = await client.getProperties();
    } catch {
      throw new AppError("Image upload has not completed", 409);
    }
    if (
      (props.blobType !== undefined && props.blobType !== "BlockBlob") ||
      !uploadedObjectMatches({
        ...input,
        actualMimeType: props.contentType,
        actualByteSize: props.contentLength,
      })
    ) {
      await deleteProfileMediaStoredObject(input.storageKey).catch(
        () => undefined,
      );
      throw new AppError(
        "Uploaded image does not match declared type or size",
        400,
      );
    }
    const sample = await client.downloadToBuffer(0, 16);
    if (!matchesBlogImageSignature(input.expectedMimeType, sample)) {
      await deleteProfileMediaStoredObject(input.storageKey).catch(
        () => undefined,
      );
      throw new AppError(
        "Image contents do not match the declared file type",
        400,
      );
    }
    return;
  }

  const config = s3StorageConfig();
  let head;
  try {
    head = await config.client.send(
      new HeadObjectCommand({ Bucket: config.bucket, Key: location.objectKey }),
    );
  } catch {
    throw new AppError("Image upload has not completed", 409);
  }
  if (
    !uploadedObjectMatches({
      ...input,
      actualMimeType: head.ContentType,
      actualByteSize: head.ContentLength,
    })
  ) {
    await deleteProfileMediaStoredObject(input.storageKey).catch(
      () => undefined,
    );
    throw new AppError(
      "Uploaded image does not match declared type or size",
      400,
    );
  }
  const sampleObj = await config.client.send(
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: location.objectKey,
      Range: "bytes=0-15",
    }),
  );
  const sample = Buffer.from(
    (await sampleObj.Body?.transformToByteArray()) || new Uint8Array(),
  );
  if (!matchesBlogImageSignature(input.expectedMimeType, sample)) {
    await deleteProfileMediaStoredObject(input.storageKey).catch(
      () => undefined,
    );
    throw new AppError(
      "Image contents do not match the declared file type",
      400,
    );
  }
}

function safeInlineName(originalName: string) {
  return originalName.replace(/[\r\n"]/g, "_");
}

export async function getProfileMediaDelivery(input: {
  storageKey: string;
  originalName: string;
  mimeType: string;
}): Promise<{ type: "redirect"; url: string; expiresInSeconds: number }> {
  const location = resolveProfileMediaStorageLocation(input.storageKey);

  if (location.provider === "azure-blob") {
    const config = azureStorageConfig();
    const client = azureBlobClient(config, location.objectKey);
    const url = await generateAzureSasUrl(config, client, {
      ...azureSasWindow(config.downloadUrlTtlSeconds),
      permissions: BlobSASPermissions.parse("r"),
      protocol: config.protocol,
      contentType: input.mimeType,
      contentDisposition: `inline; filename="${safeInlineName(input.originalName)}"`,
    });
    return {
      type: "redirect",
      url,
      expiresInSeconds: config.downloadUrlTtlSeconds,
    };
  }

  const config = s3StorageConfig();
  const url = await getSignedUrl(
    config.client,
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: location.objectKey,
      ResponseContentType: input.mimeType,
      ResponseContentDisposition: `inline; filename="${safeInlineName(input.originalName)}"`,
    }),
    { expiresIn: config.downloadUrlTtlSeconds },
  );
  return {
    type: "redirect",
    url,
    expiresInSeconds: config.downloadUrlTtlSeconds,
  };
}

export async function deleteProfileMediaStoredObject(storageKey: string) {
  const location = resolveProfileMediaStorageLocation(storageKey);

  if (location.provider === "azure-blob") {
    const config = azureStorageConfig();
    await azureBlobClient(config, location.objectKey).deleteIfExists({
      deleteSnapshots: "include",
    });
    return;
  }

  const config = s3StorageConfig();
  await config.client.send(
    new DeleteObjectCommand({ Bucket: config.bucket, Key: location.objectKey }),
  );
}
