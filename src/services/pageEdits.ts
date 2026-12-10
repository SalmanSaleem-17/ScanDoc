import { defaultCorners, isValidQuad } from "../features/crop/geometry.mjs";
import { runEngine } from "./engine";
import {
  pageUri,
  preservePageOriginal,
  replacePage,
  replacePages,
  workspaceDb,
  type DraftPage,
  type DraftPagePreparation,
} from "./workspace";

export const pageFilters = ["none", "auto", "color", "gray", "bw", "light"] as const;

export type PageFilter = (typeof pageFilters)[number];
export type PageRotation = 0 | 90 | 180 | 270;
export type PageEnhancement = {
  filter: PageFilter;
  strength: number;
  brightness: number;
  contrast: number;
};

export type PageEditRecipe = PageEnhancement & {
  corners: number[];
  rotation: PageRotation;
};

export type SavedPageEdit = { basePath: string; recipe: PageEditRecipe };
type EditTarget = {
  page: DraftPage;
  edit: SavedPageEdit;
  /** Leave the page's "check crop" flag alone: only its enhancement changed. */
  keepPreparation?: boolean;
};
export type PageEditUndo = {
  page: DraftPage;
  basePath: string;
  previous?: SavedPageEdit;
  /** What the page's crop review looked like before the edit, restored on undo. */
  preparation?: DraftPagePreparation | null;
};

export const noEnhancement: PageEnhancement = {
  filter: "none",
  strength: 1,
  brightness: 0,
  contrast: 0,
};

export function defaultPageEdit(corners = defaultCorners()): PageEditRecipe {
  return { ...noEnhancement, corners, rotation: 0 };
}

export function samePageEdit(first: PageEditRecipe, second: PageEditRecipe) {
  return (
    first.rotation === second.rotation &&
    first.filter === second.filter &&
    first.strength === second.strength &&
    first.brightness === second.brightness &&
    first.contrast === second.contrast &&
    first.corners.every((corner, index) => corner === second.corners[index])
  );
}

export function rotatePageEdit(recipe: PageEditRecipe, direction: -90 | 90): PageEditRecipe {
  const { corners, rotation } = recipe;
  const indices = direction > 0 ? [3, 0, 1, 2] : [1, 2, 3, 0];
  return {
    ...recipe,
    rotation: ((rotation + direction + 360) % 360) as PageRotation,
    corners: indices.flatMap((index) => {
      const x = corners[index * 2];
      const y = corners[index * 2 + 1];
      return direction > 0 ? [1 - y, x] : [y, 1 - x];
    }),
  };
}

function parseRecipe(json: string): PageEditRecipe {
  const recipe = JSON.parse(json) as PageEditRecipe;
  const inRange = (value: number, min: number) => Number.isFinite(value) && value >= min && value <= 1;
  if (
    !recipe ||
    !Array.isArray(recipe.corners) ||
    !isValidQuad(recipe.corners) ||
    ![0, 90, 180, 270].includes(recipe.rotation) ||
    !pageFilters.includes(recipe.filter) ||
    !inRange(recipe.strength, 0) ||
    !inRange(recipe.brightness, -1) ||
    !inRange(recipe.contrast, -1)
  ) {
    throw new Error("This page's edit settings could not be read.");
  }
  return recipe;
}

function storageEdit(edit: SavedPageEdit) {
  return { basePath: edit.basePath, recipe: JSON.stringify(edit.recipe) };
}

export async function getPageEdit(pageId: string): Promise<SavedPageEdit | undefined> {
  const row = await (await workspaceDb()).getFirstAsync<{ basePath: string; recipe: string }>(
    "SELECT basePath,recipe FROM draft_page_edits WHERE pageId=?",
    pageId,
  );
  return row ? { basePath: row.basePath, recipe: parseRecipe(row.recipe) } : undefined;
}

export function renderPageEdit(uri: string, recipe: PageEditRecipe, signal?: AbortSignal, maxEdge?: number) {
  return runEngine("edit", { uri, ...recipe, maxEdge }, { signal });
}

export async function commitPageEdit(page: DraftPage, recipe: PageEditRecipe, signal?: AbortSignal) {
  const previous = await getPageEdit(page.id);
  const basePath = previous?.basePath ?? page.path;
  const edit = { basePath, recipe };
  const result = await renderPageEdit(pageUri({ ...page, path: basePath }), recipe, signal);
  try {
    if (signal?.aborted) throw new Error("Cancelled");
    await preservePageOriginal(page);
    return await replacePage(page, result.uri!, { edit: storageEdit(edit) });
  } finally {
    result.clean();
  }
}

export async function savePageEdits(
  targets: EditTarget[],
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  const rendered: Awaited<ReturnType<typeof renderPageEdit>>[] = [];
  try {
    for (const [index, { page, edit }] of targets.entries()) {
      progress(`Preparing page ${index + 1} of ${targets.length}…`);
      rendered.push(await renderPageEdit(pageUri({ ...page, path: edit.basePath }), edit.recipe, signal));
    }
    progress(targets.length === 1 ? "Saving page…" : `Saving ${targets.length} pages…`);
    return await replacePages(targets.map(({ page, edit, keepPreparation }, index) => ({
      page,
      uri: rendered[index].uri!,
      options: { edit: storageEdit(edit), keepPreparation },
    })), signal);
  } finally {
    rendered.forEach((result) => result.clean());
  }
}

export async function undoPageEdits(
  targets: PageEditUndo[],
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  const rendered: Awaited<ReturnType<typeof renderPageEdit>>[] = [];
  try {
    const replacements = [];
    for (const [index, { page, previous, basePath, preparation }] of targets.entries()) {
      progress(`Restoring page ${index + 1} of ${targets.length}…`);
      // Put the crop review back as it was; a page that never had one keeps its flag.
      const review = preparation ? { preparation } : { keepPreparation: true };
      if (previous) {
        const result = await renderPageEdit(pageUri({ ...page, path: previous.basePath }), previous.recipe, signal);
        rendered.push(result);
        replacements.push({ page, uri: result.uri!, options: { edit: storageEdit(previous), ...review } });
      } else {
        replacements.push({ page, uri: pageUri({ ...page, path: basePath }), options: review });
      }
    }
    return await replacePages(replacements, signal);
  } finally {
    rendered.forEach((result) => result.clean());
  }
}
