export interface Holiday {
  date: string // ISO date, e.g. "2026-01-01"
  name: string
}

export interface Project {
  id: string
  project_no: string
  project_name: string
  is_active: boolean
  inserted_at: string
}

export interface Timesheet {
  id: string
  user_id: string
  date_memo: string
  description: string
  project_id: string | null
  inserted_at: string
  is_complete: boolean
  ai_summary: string | null
  start_time: string | null // "HH:MM:SS"
  end_time: string | null
  longdi_entry_id?: string | null // set on a row copied from ลงดิ
}

export interface TimesheetWithProject extends Timesheet {
  projects: { project_name: string; project_no: string } | null
}

export interface TimesheetFilters {
  date_from: string | null
  date_to: string | null
  project_id: string | null
  status: 'all' | 'complete' | 'incomplete'
}

export type ProjectInput = {
  project_no: string
  project_name: string
  is_active: boolean
}

export type TimesheetInput = {
  date_memo: string
  description: string
  project_id: string | null
  is_complete: boolean
  start_time: string | null
  end_time: string | null
  longdi_entry_id?: string | null // set on a row copied from ลงดิ
}

export type Vehicle = {
  id: string
  user_id: string
  vehicle_type: 'car' | 'motorcycle'
  license_plate: string
  is_default: boolean
  inserted_at: string
}

export type VehicleInput = {
  vehicle_type: 'car' | 'motorcycle'
  license_plate: string
  is_default: boolean
}
