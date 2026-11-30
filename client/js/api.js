// REST calls to the Pyre server.
import { S } from './store.js';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(method, path, body, { server = S.server, token = S.token } = {}) {
  let res;
  try {
    res = await fetch(server + '/api' + path, {
      method,
      headers: { ...(token ? { Authorization: token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check the address and that the server is running.");
  }
  let json = null;
  try {
    json = await res.json();
  } catch {}
  if (!res.ok) throw new ApiError(res.status, (json && json.error) || `Request failed (${res.status})`);
  return json;
}

// Uploads one file; onProgress gets 0..1.
export function upload(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', S.server + '/api/upload');
    xhr.setRequestHeader('Authorization', S.token);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name || 'file'));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 200 && json) resolve(json);
      else reject(new ApiError(xhr.status, (json && json.error) || 'Upload failed'));
    };
    xhr.onerror = () => reject(new ApiError(0, "Upload failed: can't reach the server"));
    xhr.send(file);
  });
}

// Uploaded files are stored as server-relative paths.
export const fileUrl = (u) => (u ? (u.startsWith('/') ? S.server + u : u) : null);

// Reads an image file's pixel size so chat can reserve space before it loads.
export const imageSize = (file) =>
  new Promise((resolve) => {
    if (!file.type.startsWith('image/')) return resolve({});
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve({});
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
