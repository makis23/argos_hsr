// packages/types/src/feed-analyzer/feed-item.ts

// Update the FeedItem interface to accommodate different key formats
export interface FeedItem {
    id?: string;
    title?: string;
    description?: string;
    link?: string;
    
    // Standard field names
    google_product_category?: string;
    product_type?: string;
    image_link?: string;
    shipping_weight?: string;
    mpn?: string;
    gtin?: string;
    
    // Alternative field names (to accommodate different CSV headers)
    'google product category'?: string;
    googleproductcategory?: string;
    GoogleProductCategory?: string;
    
    'product type'?: string;
    producttype?: string;
    ProductType?: string;
    
    'image link'?: string;
    imagelink?: string;
    ImageLink?: string;
    
    'shipping weight'?: string;
    shippingweight?: string;
    ShippingWeight?: string;
    
    MPN?: string;
    GTIN?: string;
    
    // Other existing fields
    price?: string;
    brand?: string;
    condition?: string;
    availability?: string;
    color?: string;
    size?: string;
    material?: string;
    gender?: string;
    age_group?: string;
    
    // Index signature for any other fields
    [key: string]: any;
  }