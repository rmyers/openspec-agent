# Spec Delta

## MODIFIED Requirements

### Requirement: Memory is reconstructible after loss
If the memory file is missing or corrupted, the system SHALL reconstruct issue entries from GitHub PR state (draft/ready, review decision, CI check status), `tasks.md` checkboxes on the branch, and comment history before making workflow decisions.

#### Scenario: Reconstruct after deletion
- **GIVEN** the memory file has been deleted
- **WHEN** the manager runs its next cycle
- **THEN** it rebuilds entries from open issues, PR state, and branch `tasks.md` before deciding actions
