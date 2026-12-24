package com.jenish.smartparking.facility.application;

import java.util.List;
import java.util.UUID;

public interface FacilityDirectory {

    List<FacilitySummary> findAssigned(List<UUID> ids);

    record FacilitySummary(UUID id, String name) { }
}
