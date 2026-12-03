import admin from 'firebase-admin'
import { AppError } from './AppError';
import path from 'path';
import fs from 'fs';

const serviceAccountPath = path.join(process.cwd(), 'alivepost.json');

// Initialise Firebase on first use rather than at import, so the server can boot
// (e.g. in local dev) without the gitignored service-account file. Only sending a
// push notification requires it.
function getMessaging() {
    if (!admin.apps.length) {
        if (!fs.existsSync(serviceAccountPath)) {
            throw new AppError(`Push notifications are not configured (${serviceAccountPath} missing)`, 500);
        }
        const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
        admin.initializeApp({
            credential: admin.credential.cert(serviceAccount)
        });
    }
    return admin.messaging();
}

export async function PushNotification({ fcmToken, title, body }: { fcmToken: string; title: string; body: string; }, extraData: { type: string; id: number; }) {
    try {
        const response = await getMessaging().send({
            token: fcmToken,
            notification: {
                title: title,
                body: body
            },
            data: {
                type: extraData.type,
                id: String(extraData.id)
            }
        })
        console.log('Successfully sent message:', response);
    } catch (error) {
        console.error('Error sending message:', error);
        throw new AppError('Fail to send notification', 500)
    }
}