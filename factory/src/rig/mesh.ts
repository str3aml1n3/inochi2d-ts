/**
 * Grid meshes. A layer becomes a cols x rows grid of quads centred on its
 * origin, so deformation bindings have interior vertices to move. Pure.
 */
export interface GridMesh {
  cols: number;
  rows: number;
  vertices: number[];
  uvs: number[];
  indices: number[];
}

/** Target cell edge in pixels, and the most cells per axis. */
export const GRID_CELL = 32;
export const GRID_MAX = 8;

export function gridSize(length: number): number {
  return Math.min(GRID_MAX, Math.max(1, Math.round(length / GRID_CELL)));
}

/** Vertices row by row, top to bottom, left to right; y points down. */
export function gridMesh(width: number, height: number, cols = gridSize(width), rows = gridSize(height)): GridMesh {
  const vertices: number[] = [];
  const uvs: number[] = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const v = r / rows;
      vertices.push(round((u - 0.5) * width), round((v - 0.5) * height));
      uvs.push(round(u), round(v));
    }
  const indices: number[] = [];
  const at = (c: number, r: number) => r * (cols + 1) + c;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) indices.push(at(c, r), at(c + 1, r), at(c + 1, r + 1), at(c + 1, r + 1), at(c, r + 1), at(c, r));
  return { cols, rows, vertices, uvs, indices };
}

/** Rounds to 1/1024: exact in float32, so plans and puppets stay byte-stable. */
export function round(v: number): number {
  const r = Math.round(v * 1024) / 1024;
  return r === 0 ? 0 : r;
}
