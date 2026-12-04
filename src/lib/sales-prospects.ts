export const PROSPECT_CATEGORIES = {
  offices: 'Offices & IT',
  healthcare: 'Healthcare',
  industrial: 'Industrial & logistics',
  retail: 'Retail',
  hospitality: 'Restaurants & hotels',
  education: 'Education',
} as const;

export type ProspectCategory = keyof typeof PROSPECT_CATEGORIES;
export type MapPoint = { lat: number; lng: number };

export const PROSPECT_RADII = [1, 3, 5, 10] as const;
export const PROSPECT_RESULT_LIMIT = 100;

export type Prospect = MapPoint & {
  id: string;
  name: string;
  industry: string;
  distance: number;
  address: string;
  phone: string;
  website: string;
  sourceUrl: string;
};
