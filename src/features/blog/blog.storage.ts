import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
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
import { BLOG_MAX_IMAGE_BYTES } from "./blog.schema";

export type BlogStorageProvider = "s3" | "azure-blob" | "local";

export const BLOG_IMAGE_MIME_SET = new Set<string>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

const AZURE_BLOB_KEY_PREFIX = "azure-blob:";
const LOCAL_KEY_PREFIX = "local:";
const LOCAL_UPLOAD_ROOT = path.resolve(process.cwd(), "uploads");
const MAX_SIGNED_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
const AZURE_SAS_CLOCK_SKEW_SECONDS = 5 * 60;
const MAX_AZURE_SAS_TTL_SECONDS =
  MAX_SIGNED_URL_TTL_SECONDS - AZURE_SAS_CLOCK_SKEW_SECONDS;

export function matchesBlogImageSignature(
  mimeType: string,
  sample: Uint8Array,
): boolean {
  const bytes = Buffer.from(sample);
  if (bytes.length < 6) return false;

  if (mimeType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "image/gif") {
    const header = bytes.subarray(0, 6).toString("ascii");
    return header === "GIF87a" || header === "GIF89a";
  }
  if (mimeType === "image/avif") {
    if (bytes.length < 12) return false;
    const box = bytes.subarray(4, 8).toString("ascii");
    const brand = bytes.subarray(8, 12).toString("ascii");
    return (
      box === "ftyp" &&
      (brand === "avif" || brand === "avis" || brand === "mif1")
    );
  }
  return false;
}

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

export function resolveBlogStorageProvider(
  value = process.env.BLOG_STORAGE_PROVIDER ?? process.env.CHAT_STORAGE_PROVIDER,
): BlogStorageProvider {
  const normalized = (value || "s3").trim().toLowerCase();
  if (normalized === "s3") return "s3";
  if (
    normalized === "blob" ||
    normalized === "azure" ||
    normalized === "azure-blob" ||
    normalized === "azure_blob"
  ) {
    return "azure-blob";
  }
  if (normalized === "local") return "local";
  throw new AppError(
    "BLOG_STORAGE_PROVIDER must be s3, azure-blob, or local",
    503,
  );
}

export function resolveBlogStorageLocation(storageKey: string): {
  provider: BlogStorageProvider;
  objectKey: string;
} {
  if (storageKey.startsWith(AZURE_BLOB_KEY_PREFIX)) {
    return {
      provider: "azure-blob",
      objectKey: storageKey.slice(AZURE_BLOB_KEY_PREFIX.length),
    };
  }
  if (storageKey.startsWith(LOCAL_KEY_PREFIX)) {
    return {
      provider: "local",
      objectKey: storageKey.slice(LOCAL_KEY_PREFIX.length),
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

  const bucket = process.env.BLOG_S3_BUCKET || process.env.CHAT_S3_BUCKET;
  const accessKeyId =
    process.env.BLOG_S3_ACCESS_KEY_ID || process.env.CHAT_S3_ACCESS_KEY_ID;
  const secretAccessKey =
    process.env.BLOG_S3_SECRET_ACCESS_KEY ||
    process.env.CHAT_S3_SECRET_ACCESS_KEY;

  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw new AppError("S3 blog image storage is not configured", 503);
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
      "Azure Blob blog image storage is not configured: container is missing",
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

export function createBlogImageIdentity(
  mimeType: string,
  provider = resolveBlogStorageProvider(),
): { id: string; storageKey: string } {
  const id = randomUUID();
  const extension = EXTENSIONS[mimeType];
  if (!extension) throw new AppError("Unsupported image type", 400);

  const objectKey = `blog/${id}${extension}`;
  const storageKey =
    provider === "azure-blob"
      ? `${AZURE_BLOB_KEY_PREFIX}${objectKey}`
      : provider === "local"
        ? `${LOCAL_KEY_PREFIX}${objectKey}`
        : objectKey;

  return { id, storageKey };
}

function localFilePath(objectKey: string): string {
  const resolved = path.resolve(LOCAL_UPLOAD_ROOT, objectKey);
  if (!resolved.startsWith(LOCAL_UPLOAD_ROOT + path.sep)) {
    throw new AppError("Invalid storage path", 400);
  }
  return resolved;
}

export async function uploadBlogImageBuffer(input: {
  storageKey: string;
  mimeType: string;
  buffer: Buffer;
}) {
  const location = resolveBlogStorageLocation(input.storageKey);

  if (location.provider === "local") {
    const target = localFilePath(location.objectKey);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, input.buffer);
    return;
  }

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

export async function createBlogPresignedUpload(input: {
  storageKey: string;
  mimeType: string;
  byteSize: number;
}) {
  const location = resolveBlogStorageLocation(input.storageKey);

  if (location.provider === "local") {
    throw new AppError(
      "Presigned uploads are not available with local storage; use direct upload",
      400,
    );
  }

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
    (input.actualByteSize ?? 0) <= BLOG_MAX_IMAGE_BYTES
  );
}

export async function verifyBlogUploadedObject(input: {
  storageKey: string;
  expectedMimeType: string;
  expectedByteSize: number;
}) {
  const location = resolveBlogStorageLocation(input.storageKey);

  if (location.provider === "local") {
    const target = localFilePath(location.objectKey);
    const buf = await readFile(target).catch(() => {
      throw new AppError("Image upload has not completed", 409);
    });
    if (
      buf.length !== input.expectedByteSize ||
      !matchesBlogImageSignature(input.expectedMimeType, buf.subarray(0, 16))
    ) {
      await unlink(target).catch(() => undefined);
      throw new AppError("Uploaded image failed validation", 400);
    }
    return;
  }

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
      await deleteBlogStoredObject(input.storageKey).catch(() => undefined);
      throw new AppError(
        "Uploaded image does not match declared type or size",
        400,
      );
    }
    const sample = await client.downloadToBuffer(0, 16);
    if (!matchesBlogImageSignature(input.expectedMimeType, sample)) {
      await deleteBlogStoredObject(input.storageKey).catch(() => undefined);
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
    await deleteBlogStoredObject(input.storageKey).catch(() => undefined);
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
    await deleteBlogStoredObject(input.storageKey).catch(() => undefined);
    throw new AppError(
      "Image contents do not match the declared file type",
      400,
    );
  }
}

function safeInlineName(originalName: string) {
  return originalName.replace(/[\r\n"]/g, "_");
}

export async function getBlogImageDelivery(input: {
  storageKey: string;
  originalName: string;
  mimeType: string;
}): Promise<
  | { type: "redirect"; url: string; expiresInSeconds: number }
  | { type: "buffer"; buffer: Buffer; mimeType: string }
> {
  const location = resolveBlogStorageLocation(input.storageKey);

  if (location.provider === "local") {
    const target = localFilePath(location.objectKey);
    const buffer = await readFile(target).catch(() => {
      throw new AppError("Blog image not found", 404);
    });
    return { type: "buffer", buffer, mimeType: input.mimeType };
  }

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

export async function deleteBlogStoredObject(storageKey: string) {
  const location = resolveBlogStorageLocation(storageKey);

  if (location.provider === "local") {
    const target = localFilePath(location.objectKey);
    await unlink(target).catch(() => undefined);
    return;
  }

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
