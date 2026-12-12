export type ActivityKind = 'system' | 'switch' | 'check' | 'zoom' | 'error';

export interface ActivityEntry {
  id: number;
  kind: ActivityKind;
  text: string;
  at: string;
}
