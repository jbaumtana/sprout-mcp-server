export type ResponseFormat = "markdown" | "json";

export interface SproutCustomer {
  customer_id: number;
  name: string;
}

export interface SproutProfile {
  customer_profile_id: number;
  network_type: string;
  name: string;
  native_name: string;
  native_id: string;
  groups: number[];
  network_metadata?: Record<string, unknown>;
}

export interface SproutApiResponse<T> {
  data: T[];
  paging?: IndexPaging;
  error?: string;
}

export interface IndexPaging {
  current_page: number;
  total_pages: number;
}

export interface ToolResponse {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
  [key: string]: unknown;
}
