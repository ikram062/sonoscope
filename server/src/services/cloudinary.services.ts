import { v2 as cloudinary } from 'cloudinary'

// Saved loops live on Cloudinary. Audio is a "video" resource there.
// Configured from CLOUDINARY_URL (cloudinary://<api_key>:<api_secret>@<cloud_name>).

let configured: string | null = null

/** Configure the SDK from CLOUDINARY_URL; false when it isn't set (or is malformed). */
export function cloudinaryReady(): boolean {
  const raw = process.env.CLOUDINARY_URL?.trim()
  if (!raw) return false
  if (configured === raw) return true
  try {
    const url = new URL(raw)
    if (url.protocol !== 'cloudinary:' || !url.hostname || !url.username || !url.password) return false
    cloudinary.config({
      cloud_name: url.hostname,
      api_key: decodeURIComponent(url.username),
      api_secret: decodeURIComponent(url.password),
      secure: true,
      // Optional settings as query parameters, as Cloudinary documents (e.g. ?upload_prefix=…).
      ...Object.fromEntries(url.searchParams),
    })
    configured = raw
    return true
  } catch {
    return false
  }
}

/** Upload one WAV under `folder` as `name`; resolves to its HTTPS URL. */
export function uploadAudio(data: Buffer, folder: string, name: string): Promise<string> {
  return new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ resource_type: 'video', folder, public_id: name, overwrite: false }, (err, res) => {
        if (err || !res) reject(new Error(err?.message ?? 'Cloudinary upload failed'))
        else resolve(res.secure_url)
      })
      .end(data)
  })
}

/** Delete everything under `folder`, then the folder. Best effort: never throws. */
export async function deleteFolder(folder: string) {
  try {
    await cloudinary.api.delete_resources_by_prefix(`${folder}/`, { resource_type: 'video' })
    await cloudinary.api.delete_folder(folder)
  } catch {
    /* already gone, or Cloudinary unreachable: nothing left to do here */
  }
}
