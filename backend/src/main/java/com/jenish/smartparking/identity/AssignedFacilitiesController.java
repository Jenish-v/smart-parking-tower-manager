package com.jenish.smartparking.identity;

import com.jenish.smartparking.facility.application.FacilityDirectory;
import com.jenish.smartparking.facility.application.FacilityDirectory.FacilitySummary;
import java.util.List;
import org.springframework.context.annotation.Lazy;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AssignedFacilitiesController {

    private final FacilityDirectory directory;

    public AssignedFacilitiesController(@Lazy FacilityDirectory directory) {
        this.directory = directory;
    }

    @GetMapping("/api/v1/facilities")
    public ResponseEntity<List<FacilitySummary>> assignedFacilities(Authentication authentication) {
        var ids = FacilityAccess.assignedFacilities(authentication);
        var facilities = ids.isEmpty() ? List.<FacilitySummary>of() : directory.findAssigned(ids);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(facilities);
    }
}
