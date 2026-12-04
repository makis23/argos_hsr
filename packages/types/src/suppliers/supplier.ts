// packages/types/src/suppliers/supplier.ts
export interface Supplier {
    id: number;
    name: string;
    apiType: string; // e.g., 'aqua-quickship', 'other-supplier'
    isActive: boolean;
    config?: Record<string, unknown>;
  }
  
  export interface SupplierProduct {
    id: string;
    sku: string;
    name: string;
    description?: string;
    price: number;
    inventory: number;
    supplier: {
      id: number;
      name: string;
    };
  }