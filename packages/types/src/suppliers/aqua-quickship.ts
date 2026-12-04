// packages/types/src/suppliers/aqua-quickship.ts
export interface AquaQuickShipConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  customerAccountId: string;
  warehouseId: string;
}

export interface AquaQuickShipToken {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope?: string;
}

export interface AquaProductAttribute {
  name: string;
  value: string;
}

export interface AquaProductMedia {
  url: string;
  type: string;
  subtype: string;
  filename: string;
  index: number;
}

export interface AquaQuickShipProduct {
  productId: string;
  sku: string;
  name: string;
  description: string;
  manufacturer: string;
  categoryId: string;
  categoryName: string;
  productGroupId: string;
  productGroupName: string;
  upcCode: string;
  unitCost: number;
  msrp: number;
  weight: number;
  weightUOM: string;
  length: number;
  width: number;
  height: number;
  dimensionUOM: string;
  partnumber?: string;
  customerPartNumber?: string;
  mfg?: string;
  insertedOrUpdatedId?: string;
  inventory: {
    quantity: number;
    warehouseId: string;
    warehouseName: string;
  
    ltlOnly?: boolean;
    price?: number;
    availableInventory?: number;
    aquaShipUOM?: string;
  }[];
  // New fields for enhanced data
  attributes?: AquaProductAttribute[];
  media?: AquaProductMedia[];
  discontinued?: boolean;
}

export interface AquaQuickShipInventory {
  productId: string;
  partnumber: string;
  
  availableInventory: number;
  aquaShipUOM: string;
  price: number;
  lastUpdate: string;
}

export interface AquaQuickShipResponse<T> {
  data: T;
  isSuccess: boolean;
  message?: string;
  statusCode: number;
}

export interface AquaQuickShipError extends Error {
  status?: number;
  response?: any;
}