-- 1.21.5: a session's board comes only from its repository's linked board, hello board_id or set_working. Boards a
-- session adopted by writing to a card were stored as 'inferred' (as was set_working's, which now stores 'working');
-- clear them on every session, ended ones too: since 1.21.4 most ended sessions keep ended_at empty, and an ended
-- session's board is still shown on the Agents page and carried over by a resume. A session really working there gets
-- its board back on its next set_working.
UPDATE "agent_sessions" SET "board_id" = NULL, "board_from" = NULL WHERE "board_from" = 'inferred';
