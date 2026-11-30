import type { Segment, TimestampMode, TranscriptionMode } from "./postprocess";

export type { Segment, TimestampMode, TranscriptionMode };

export type JobStatus = "processing" | "completed" | "failed";

export interface TranscriptionSummary {
  id: string;
  title: string;
  original_filename: string;
  file_size: number;
  duration_seconds: number | null;
  language: string;
  transcription_mode: TranscriptionMode;
  timestamp_mode: TimestampMode;
  status: JobStatus;
  progress_percent: number;
  current_step: string;
  current_chunk: number;
  total_chunks: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface Transcription extends TranscriptionSummary {
  raw_text: string;
  edited_text: string;
  segments: Segment[];
}

export type DocumentType = "executive_summary" | "minutes" | "next_steps" | "followup";

export interface DocumentTypeInfo {
  type: DocumentType;
  label: string;
  description: string;
}

export const DOCUMENT_TYPES: DocumentTypeInfo[] = [
  {
    type: "executive_summary",
    label: "Executive summary",
    description: "Kort overblik til ledelsen — de vigtigste pointer, beslutninger og konklusioner.",
  },
  { type: "minutes", label: "Referat", description: "Struktureret referat med emner, diskussioner og beslutninger." },
  { type: "next_steps", label: "Næste skridt", description: "Liste over konkrete aftaler: hvad skal gøres, af hvem, og hvornår." },
  { type: "followup", label: "Opfølgning", description: "Opfølgningsplan med åbne spørgsmål, uafklarede punkter og næste trin." },
];
