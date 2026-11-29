export interface Rect { x: number; y: number; w: number; h: number }

export interface TextBox extends Rect {
  kind: 'text' | 'math' | 'svg' | 'control';
  text: string;
  clip?: Rect;
  scrolls?: boolean;
  fg: string;
  bg: string;
  px: number;
  muted?: boolean;
  rotated?: boolean;
}

export interface StateGeometry {
  /** `step:n` or `param:i:value`. */
  state: string;
  width: number;
  rect: Rect;
  texts: TextBox[];
  badAttributes: string[];
  error?: string;
  pageScrollsSideways: boolean;
}

export interface VisualInfo {
  kind: 'figure' | 'mermaid';
  steps: number;
  params: { label: string; min: number; max: number; value: number }[];
}
