const MAX_BYTES = 500_000;

/** Reduce la foto hasta que quepa en la base, que acepta 500 KB. */
export async function prepareReceipt(file: File) {
  let blob: Blob = file;
  if (file.type.startsWith("image/")) {
    const image = await createImageBitmap(file).catch(() => { throw new Error("No pudimos leer esa foto. Prueba con una captura."); });
    for (const side of [1600, 1200, 900]) {
      const scale = Math.min(1, side / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No pudimos preparar la foto."))), "image/jpeg", 0.8));
      if (blob.size <= MAX_BYTES) break;
    }
  } else if (file.type !== "application/pdf") {
    throw new Error("Solo aceptamos fotos o PDF.");
  }
  if (blob.size > MAX_BYTES) throw new Error("El archivo pesa más de 500 KB. Prueba con una foto o captura.");
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("No pudimos leer el archivo."));
    reader.readAsDataURL(blob);
  });
  return { type: blob.type, base64: url.slice(url.indexOf(",") + 1) };
}
