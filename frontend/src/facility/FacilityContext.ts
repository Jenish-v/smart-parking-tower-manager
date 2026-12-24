import { createContext, useContext } from 'react'

import type { AssignedFacility } from '../api/facilities'
import { referenceFacilityId } from '../config'

interface FacilityContextValue {
  id: string
  name?: string
  choices: AssignedFacility[]
  select?: (id: string) => void
}

export const FacilityContext = createContext<FacilityContextValue>({ id: referenceFacilityId, choices: [] })

export function useFacility() {
  return useContext(FacilityContext)
}
