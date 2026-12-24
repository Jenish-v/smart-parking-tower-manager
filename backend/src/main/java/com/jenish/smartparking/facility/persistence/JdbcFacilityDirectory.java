package com.jenish.smartparking.facility.persistence;

import com.jenish.smartparking.facility.application.FacilityDirectory;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
@Lazy
public class JdbcFacilityDirectory implements FacilityDirectory {

    private final JdbcClient jdbc;

    public JdbcFacilityDirectory(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public List<FacilitySummary> findAssigned(List<UUID> ids) {
        return jdbc.sql("SELECT id, name FROM facilities WHERE id IN (:ids) ORDER BY name, id")
                .param("ids", ids)
                .query((row, index) -> new FacilitySummary(row.getObject("id", UUID.class), row.getString("name")))
                .list();
    }
}
