import express from "express";
import dotenv from "dotenv";
import "./database/database.js";
import bookRoutes from "./routes/books.js";
import translationRoutes from "./routes/translations.js";
import exportRoutes from "./routes/exports.js";
import bookTranslationRoutes from "./routes/bookTranslation.js";
import translationJobRoutes from "./routes/translationJobs.js";
import { translationJobRepository, } from "./database/translationJobRepository.js";
import { translationProcessingGuard, } from "./middleware/translationProcessingGuard.js";
import glossaryRoutes from "./routes/glossary.js";
import glossaryRetranslationRoutes from "./routes/glossaryRetranslation.js";
import translationQualityRoutes from "./routes/translationQuality.js";
import exportReadinessRoutes from "./routes/exportReadiness.js";
import manualTranslationEditRoutes from "./routes/manualTranslationEdits.js";
import manualReviewRoutes from "./routes/manualReview.js";
dotenv.config();
const app = express();
const PORT = 3001;
app.use(express.json());
// Test endpoint
app.get("/api/health", (_req, res) => {
    res.json({
        status: "ok",
        message: "Book Translator API is running"
    });
});
app.use("/api/books/:bookId/glossary", glossaryRoutes);
app.use("/api/books", bookRoutes);
app.use("/api/translations", translationProcessingGuard, translationRoutes);
app.use("/api/exports", exportRoutes);
app.use("/api/book-translation", bookTranslationRoutes);
app.use("/api/translation-jobs", translationJobRoutes);
app.use("/api/glossary-retranslation", glossaryRetranslationRoutes);
app.use("/api/translation-quality", translationQualityRoutes);
app.use("/api/export-readiness", exportReadinessRoutes);
app.use("/api/manual-translations", manualTranslationEditRoutes);
app.use("/api/manual-review", manualReviewRoutes);
// A process restart interrupts in-flight jobs.
// Their completed blocks remain saved in SQLite.
const recoveredJobs = translationJobRepository.recoverInterruptedJobs();
if (recoveredJobs > 0) {
    console.log(`Recovered ${recoveredJobs} interrupted ` +
        `translation job(s). They are now paused.`);
}
app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
