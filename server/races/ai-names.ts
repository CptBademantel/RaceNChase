/** What AI cars can be called. More names than a tournament has places, and short enough for a phone. */
export const AI_NAMES = [
  'Apex', 'Axle', 'Blaze', 'Bolt', 'Bumper', 'Clutch', 'Comet', 'Diesel', 'Dynamo', 'Fender',
  'Flash', 'Gizmo', 'Grip', 'Hubcap', 'Jet', 'Lugnut', 'Nitro', 'Octane', 'Pepper', 'Piston',
  'Rocket', 'Rusty', 'Skid', 'Sparky', 'Sprint', 'Torque', 'Vroom', 'Widget', 'Ziggy', 'Zoom',
] as const;

/** A random name for a new AI car, which nobody among these players has yet. */
export function aiName(players: readonly { readonly name: string }[]): string {
  const taken = new Set(players.map((p) => p.name.toLowerCase()));
  const free = AI_NAMES.filter((name) => !taken.has(name.toLowerCase()));
  return free[Math.floor(Math.random() * free.length)]!;
}
