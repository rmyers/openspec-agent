# manager-loop Delta

## ADDED Requirements

### Requirement: Snapshot limits untrusted comment bodies
The manager snapshot SHALL include the full body of a comment only when memory shows the comment as unprocessed (its id is newer than the issue's recorded `last-processed-issue-comment`, or the memory entry is missing so nothing is known to be processed). Processed comments SHALL appear with identifier, author, role, and timestamp only — no body. The existing most-recent-comments cap still applies to the ids carried. This filtering SHALL be computed mechanically from memory's recorded identifiers and comment ids; it SHALL NOT interpret comment content.

#### Scenario: Processed comment body withheld
- **GIVEN** memory records `last-processed-issue-comment` at comment id 100 for issue 42
- **WHEN** the snapshot for issue 42 is built and the issue has comments 90, 100, and 110
- **THEN** comments 90 and 100 carry id, author, role, and timestamp without body, and comment 110 carries its full body

#### Scenario: Missing memory exposes bodies
- **GIVEN** issue 42 has no memory entry
- **WHEN** the snapshot for issue 42 is built
- **THEN** the most recent comments carry their full bodies, because no comment is known to be processed

#### Scenario: Filtering never reads content
- **WHEN** the snapshot is built
- **THEN** which comments carry bodies is decided solely from memory's recorded identifiers and comment ids, never from comment text
