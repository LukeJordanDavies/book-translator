-- Add this block ONCE near the bottom of server/src/database/database.ts,
-- after CREATE TABLE IF NOT EXISTS translation_quality_reviews.
-- Do not run this .sql file separately; include the block in your existing db.exec.
CREATE TRIGGER IF NOT EXISTS invalidate_quality_review_after_translation_change
AFTER UPDATE OF translated_text, translated_html ON translations
WHEN OLD.translated_text IS NOT NEW.translated_text
  OR OLD.translated_html IS NOT NEW.translated_html
BEGIN
  DELETE FROM translation_quality_reviews
  WHERE block_id = NEW.block_id
    AND target_language = NEW.target_language
    AND style = NEW.style
    AND context_mode = NEW.context_mode;
END;
