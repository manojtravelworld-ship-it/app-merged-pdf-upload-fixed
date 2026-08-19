export type VisualObject = {
  id: string; type: string; x?: number; y?: number; width?: number; height?: number; radius?: number;
  points?: number[]; text?: string; latex?: string; fontSize?: number; stroke?: string; fill?: string;
  strokeWidth?: number; opacity?: number; rotation?: number; scale?: number; draggable?: boolean; interactive?: boolean;
};
export type VisualAction = { type: string; target?: string; duration?: number; x?: number; y?: number; scale?: number; rotation?: number; color?: string; };
export type VisualScene = { id: string; title: string; narration?: string; duration?: number; engine?: string; objects: VisualObject[]; actions: VisualAction[]; source_page?: number; source_unit?: string; source_excerpt?: string; spotlight?: string; };
export type VisualAnimationSpec = { version: string; title: string; description?: string; renderer?: string; scenes: VisualScene[]; run_id?: string; learner?: { language?: string }; sourceMetadata?: Record<string, unknown>; };
