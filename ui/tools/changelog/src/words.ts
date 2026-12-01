const words = (list: string): readonly string[] => list.trim().split(/\s+/);

const ADJECTIVES = words(`
  brave calm clever cosy curious eager fancy fluffy gentle giant happy humble jolly kind lazy lively lucky mighty
  modern nimble noisy odd polite proud quick quiet rapid shiny silly sleepy smooth sour spicy swift tame tidy tiny
  warm wild witty
`);

const NOUNS = words(`
  badgers bears beavers bees cats crabs crows deer dogs dolphins ducks eagles falcons ferrets foxes frogs geese goats
  hawks hedgehogs horses koalas lemurs lions llamas moles moose otters owls pandas parrots penguins rabbits ravens
  seals sheep snails swans tigers wolves
`);

const VERBS = words(`
  bake bounce build chase climb cook dance dig doze draw dream drift fly giggle glow hide hum jump juggle knit laugh
  march nap paint play race read roam sing skip sleep smile sneeze swim talk travel wander wave whistle yawn
`);

const pick = (list: readonly string[], random: () => number): string =>
  list[Math.floor(random() * list.length)] ?? list[0] ?? '';

/** A memorable, low-collision file name such as `brave-otters-dance`. */
export function randomName(random: () => number = Math.random): string {
  return `${pick(ADJECTIVES, random)}-${pick(NOUNS, random)}-${pick(VERBS, random)}`;
}
