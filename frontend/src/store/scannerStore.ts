import { create } from 'zustand';

export interface ScanResult {
  document_type: string;
  extracted_text: string;
  key_clauses: string[];
  parties: string[];
  important_dates: string[];
  financial_figures: string[];
  summary: string;
  image_uri?: string;
}

interface ScannerStore {
  result: ScanResult | null;
  setScanResult: (r: ScanResult) => void;
  clearScanResult: () => void;
}

export const useScannerStore = create<ScannerStore>((set) => ({
  result: null,
  setScanResult: (r) => set({ result: r }),
  clearScanResult: () => set({ result: null }),
}));
