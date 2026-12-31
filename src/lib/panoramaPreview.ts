const PREVIEW_WIDTH = 1600;
const PREVIEW_QUALITY = 0.8;

export function panoramaPreviewPath(imagePath: string): string {
  return `${imagePath}.preview.jpg`;
}

export async function createPanoramaPreview(source: Blob): Promise<Blob> {
  const image = await createImageBitmap(source, {
    resizeWidth: PREVIEW_WIDTH,
    resizeQuality: "high",
  });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a canvas for the panorama preview.");
    context.drawImage(image, 0, 0);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (preview) => {
          if (preview) resolve(preview);
          else reject(new Error("Could not encode the panorama preview."));
        },
        "image/jpeg",
        PREVIEW_QUALITY,
      );
    });
  } finally {
    image.close();
  }
}
