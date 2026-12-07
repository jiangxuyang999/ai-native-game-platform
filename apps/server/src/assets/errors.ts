export class AssetError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AssetError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const assetBusy = () => new AssetError(503, 'ASSET_BUSY', '角色图处理繁忙，请稍后重试。');
