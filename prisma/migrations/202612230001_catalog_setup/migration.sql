ALTER TABLE "RecipeStep" ADD COLUMN "isOutput" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "dependsOnOrder" INTEGER;
ALTER TABLE "BatchStep" ADD COLUMN "isOutput" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "dependsOnRecipeStepId" TEXT;
CREATE TABLE "RecipeRevision" (
  "id" TEXT PRIMARY KEY,
  "recipeId" TEXT NOT NULL REFERENCES "Recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actor" TEXT NOT NULL,
  "changes" TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RecipeRevision_recipeId_createdAt_idx" ON "RecipeRevision" ("recipeId", "createdAt");
