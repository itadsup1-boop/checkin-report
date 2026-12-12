import { compressImage } from '../../../warehouse/import/media/image-compressor.js';

// Dùng chung bản ảnh đã chuẩn bị cho quét phiếu và bàn giao.
const preparedPhotos = new WeakMap();

export function prepareCustomerFile(file) {
    if (!file.type.startsWith('image/') && !/\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) {
        return Promise.resolve(file);
    }
    if (!preparedPhotos.has(file)) {
        const prepared = preparePhoto(file).catch(error => {
            preparedPhotos.delete(file);
            throw error;
        });
        preparedPhotos.set(file, prepared);
    }
    return preparedPhotos.get(file);
}

async function preparePhoto(file) {
    const forceJpeg = !['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
    try {
        const result = await compressImage(file, {
            maxBytes: 800 * 1024,
            maxDimension: 2200,
            forceJpeg
        });
        if (result !== file) return result;
    } catch {
        if (forceJpeg) throw new Error('Không đọc được ảnh này. Hãy chọn ảnh JPEG hoặc PNG.');
    }
    // Tách khỏi tệp tạm của camera trong WebView trước khi tạo FormData.
    try {
        const bytes = await file.arrayBuffer();
        if (!bytes.byteLength) throw new Error();
        return new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
    } catch {
        throw new Error('Không đọc được tệp ảnh. Hãy chọn lại ảnh từ thư viện.');
    }
}
