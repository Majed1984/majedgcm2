import { z } from 'zod';

export const ENQUIRY_CATEGORIES = [
  { value: 'MANPOWER', label: 'Manpower' },
  { value: 'EQUIPMENT', label: 'Equipment' },
  { value: 'MATERIAL', label: 'Material' },
  { value: 'PROJECT', label: 'Project' },
] as const;
export const PROJECT_DISCIPLINES = [
  { value: 'ELECTRICAL', label: 'Electrical' },
  { value: 'CIVIL', label: 'Civil' },
  { value: 'MECHANICAL', label: 'Mechanical' },
  { value: 'INSTRUMENTATION', label: 'Instrumentation & Control' },
  { value: 'MEP', label: 'MEP' },
  { value: 'INFRASTRUCTURE', label: 'Infrastructure' },
  { value: 'MULTIDISCIPLINE', label: 'Multidiscipline' },
  { value: 'OTHER', label: 'Other' },
] as const;
export const enquiryCategorySchema = z.enum(['MANPOWER', 'EQUIPMENT', 'MATERIAL', 'PROJECT']);
export const projectDisciplineSchema = z.enum(['ELECTRICAL', 'CIVIL', 'MECHANICAL', 'INSTRUMENTATION', 'MEP', 'INFRASTRUCTURE', 'MULTIDISCIPLINE', 'OTHER']);
export function classificationError(category: unknown, discipline: unknown): string | null {
  if (category != null && !enquiryCategorySchema.safeParse(category).success) return 'Select a valid enquiry type.';
  if (discipline != null && !projectDisciplineSchema.safeParse(discipline).success) return 'Select a valid project discipline.';
  if (category === 'PROJECT' && !discipline) return 'Project discipline is required for project enquiries.';
  if (category !== 'PROJECT' && discipline != null) return 'Project discipline applies only to project enquiries.';
  return null;
}
export function enquiryClassificationLabel(record: { enquiryCategory?: string | null; projectDiscipline?: string | null }): string {
  const category = ENQUIRY_CATEGORIES.find(item => item.value === record.enquiryCategory)?.label;
  const discipline = PROJECT_DISCIPLINES.find(item => item.value === record.projectDiscipline)?.label;
  return category ? category + (record.enquiryCategory === 'PROJECT' && discipline ? ` · ${discipline}` : '') : 'Unclassified';
}
