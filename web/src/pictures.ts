import { uploadFile, type FileInfo } from './api.ts'

const LONGEST = 2000

/** Uploads a file; photos are first turned into a JPEG that stays readable, loads fast on mobile data and no longer says where it was taken. */
export async function uploadPicture(file: File): Promise<FileInfo> {
  if (!file.type.startsWith('image/')) return uploadFile(file)
  const photo = await createImageBitmap(file).catch(() => null)
  // A format this browser cannot open goes up as it is; the server says which types it takes.
  if (!photo) return uploadFile(file)
  const scale = Math.min(1, LONGEST / Math.max(photo.width, photo.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(photo.width * scale)
  canvas.height = Math.round(photo.height * scale)
  const paper = canvas.getContext('2d')!
  paper.fillStyle = '#fff'
  paper.fillRect(0, 0, canvas.width, canvas.height)
  paper.drawImage(photo, 0, 0, canvas.width, canvas.height)
  photo.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
  return uploadFile(blob ? new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`) : file)
}
