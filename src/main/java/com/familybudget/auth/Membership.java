package com.familybudget.auth;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;

/** A person's place in a household. Owners can remove members; everyone can invite. */
@Entity
@Table(name = "membership", uniqueConstraints = @UniqueConstraint(columnNames = {"household_id", "user_id"}))
@Getter
@Setter
@NoArgsConstructor
public class Membership {

    public static final String OWNER  = "OWNER";
    public static final String MEMBER = "MEMBER";

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "household_id", nullable = false, length = 36)
    private String householdId;

    @Column(name = "user_id", nullable = false, length = 36)
    private String userId;

    @Column(nullable = false, length = 10)
    private String role;

    @Column(name = "joined_at", nullable = false)
    private Instant joinedAt = Instant.now();

    public Membership(String householdId, String userId, String role) {
        this.householdId = householdId;
        this.userId = userId;
        this.role = role;
    }

    public boolean isOwner() { return OWNER.equals(role); }
}
