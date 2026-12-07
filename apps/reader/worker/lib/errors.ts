/** Typed API errors that serialize into `{ error, message, field? }`. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = 'error',
    public readonly field?: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export const badRequest = (message = '请求参数不合法', field?: string) =>
  new ApiError(400, message, 'invalid_request', field)

export const unauthorized = (message = '请先登录') =>
  new ApiError(401, message, 'unauthorized')

export const forbidden = (message = '没有权限执行此操作') =>
  new ApiError(403, message, 'forbidden')

export const notFound = (message = '资源不存在') =>
  new ApiError(404, message, 'not_found')

export const conflict = (message = '操作冲突') =>
  new ApiError(409, message, 'conflict')

export const tooManyRequests = (message = '操作过于频繁，请稍后再试') =>
  new ApiError(429, message, 'rate_limited')

export const payloadTooLarge = (message = '文件过大') =>
  new ApiError(413, message, 'payload_too_large')

export const unsupportedMedia = (message = '文件格式不支持') =>
  new ApiError(415, message, 'unsupported_media')
