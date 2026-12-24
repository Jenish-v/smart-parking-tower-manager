import { request } from './http'

export interface AssignedFacility {
  id: string
  name: string
}

export function listAssignedFacilities(signal: AbortSignal) {
  return request<AssignedFacility[]>('/api/v1/facilities', { signal, cache: 'no-store' })
}
