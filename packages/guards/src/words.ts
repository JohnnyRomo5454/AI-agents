/** Too common to say what a sentence is about. */
const COMMON = new Set(
  (
    "the a an and or but is are was were be been it its this that these those of to in on at for from with by as we you your our they he she i my me us do does did have has had will can could would should may there here if so not no yes just only also about per each every up out than then more most less least all any some what which when where who how costs cost price prices charge charges total pay starts start takes take " +
    "el la los las un una unos unas y o pero es son era ser esta estan este estos estas esto eso de del al en para por con sin como que se su sus nos nuestro nuestra tu tus te le les lo yo mi me ha he hay si no solo tambien cada mas menos muy todo todos cual cuando donde quien cuanto cuesta cuestan precio precios cobramos total vale valen dura duran empieza"
  ).split(" "),
);

/** Without the endings of number and gender: "cleanings" and "cleaning" are the same subject. */
const stem = (word: string): string => (/\d/.test(word) ? word : word.replace(/(?:es|s)$/, "").slice(0, 7));

/** From folded text: the words that say what it talks about, codes and plain numbers included. */
export function wordsOf(folded: string): Set<string> {
  const words = folded.match(/\p{L}{1,6}-\d+|[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => !COMMON.has(word) && (word.length > 1 || /\d/.test(word))).map(stem));
}
