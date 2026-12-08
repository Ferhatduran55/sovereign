/**
 * Linguistic procedural name generator for all 8 cultures.
 * Uses culture-specific phonetic prefix + root + suffix combinatorics for people, dynasties, realms, and settlements.
 */
import type { CultureId } from '../../shared/types/world';
import { Rng } from './math';

export type NameKind = 'person' | 'dynasty' | 'realm' | 'city' | 'castle' | 'village' | 'province';

interface CultureLexicon {
  personPre: string[];
  personRoot: string[];
  personSuf: string[];
  dynPre: string[];
  dynSuf: string[];
  placePre: string[];
  placeRoot: string[];
  citySuf: string[];
  castleSuf: string[];
  villageSuf: string[];
  realmSuf: string[];
}

const LEXICON: Record<CultureId, CultureLexicon> = {
  feudal: {
    personPre: ['Al', 'Ed', 'God', 'Rob', 'Wil', 'Rich', 'Hen', 'Bal', 'Row', 'Ced', 'Iso', 'El', 'Gui', 'Thib'],
    personRoot: ['d', 'mund', 'frey', 'ert', 'iam', 'ard', 'ry', 'win', 'ric', 'an', 'lde', 'enor', 'laume', 'aut'],
    personSuf: ['', '', 'son', 'win', 'ard', 'ric'],
    dynPre: ['Val', 'Mont', 'Haw', 'Rav', 'Beau', 'Ash', 'Black', 'Gold', 'Oak', 'Iron', 'West', 'High'],
    dynSuf: ['erian', 'clair', 'thorne', 'wood', 'fort', 'mere', 'croft', 'guard', 'hart', 'crest'],
    placePre: ['Al', 'Ber', 'Cas', 'Dun', 'El', 'Gar', 'Hol', 'Kel', 'Mar', 'Nor', 'Rav', 'Tor', 'Val', 'West'],
    placeRoot: ['der', 'wick', 'en', 'more', 'stone', 'brook', 'hill', 'oak', 'ash', 'wyn', ''],
    citySuf: ['burg', 'haven', 'gate', 'minster', 'caster', 'port', 'bridge'],
    castleSuf: ['hold', 'keep', 'guard', 'crag', 'watch', 'crest', 'helm'],
    villageSuf: ['wick', 'ton', 'ford', 'stead', 'dale', 'field', 'by', 'moor'],
    realmSuf: ['mark', 'land', 'vale', 'reach', 'shire', 'ia', 'reich'],
  },
  anatolian: {
    personPre: ['Meh', 'Or', 'Sel', 'Kem', 'Mur', 'Os', 'Bay', 'Sül', 'Al', 'Dem', 'Turg', 'Yıl', 'Ley', 'Ay'],
    personRoot: ['med', 'han', 'im', 'al', 'ad', 'man', 'ezid', 'eyman', 'pars', 'ir', 'ut', 'dız', 'la', 'şe'],
    personSuf: ['', '', 'şah', 'han', 'bey'],
    dynPre: ['Osman', 'Selçuk', 'Karaman', 'Aydın', 'Candar', 'Dulkad', 'Kızıl', 'Ak', 'Gök', 'Demir', 'Er', 'Tuğ'],
    dynSuf: ['oğlu', 'lı', 'han', 'beyli', 'zade', 'yürek'],
    placePre: ['Kar', 'Ak', 'Kız', 'Yeş', 'Siv', 'Kon', 'Erz', 'Bur', 'İz', 'An', 'Mal', 'Kay', 'Tra', 'Diy'],
    placeRoot: ['a', 'su', 'il', 'tepe', 'dağ', 'ova', 'pınar', 'göl', 'taş', 'yurt', ''],
    citySuf: ['şehir', 'saray', 'pazar', 'abad', 'konak', 'hisar'],
    castleSuf: ['kale', 'hisar', 'burç', 'kıran', 'geçit', 'kaya'],
    villageSuf: ['köy', 'oba', 'yurt', 'pınar', 'dere', 'yayla', 'viran'],
    realmSuf: ['eli', 'iye', 'istan', 'hanlığı', 'yurdu', 'beyliği'],
  },
  steppe: {
    personPre: ['Tem', 'Ba', 'Ka', 'Ars', 'Sub', 'Tog', 'Chag', 'Mön', 'Kub', 'Ber', 'No', 'Og', 'Toğ', 'Kür'],
    personRoot: ['ur', 'tu', 'an', 'lan', 'utai', 'han', 'atai', 'ke', 'lai', 'ke', 'gai', 'dei', 'rul', 'şad'],
    personSuf: ['', '', 'tai', 'kan', 'chi'],
    dynPre: ['Borj', 'Kip', 'Ogh', 'Kara', 'Altan', 'Teng', 'Börü', 'Boz', 'Ak', 'Demir', 'Bay', 'Sarı'],
    dynSuf: ['igin', 'chak', 'uz', 'khan', 'tay', 'orda', 'boğa'],
    placePre: ['Kara', 'Altan', 'Kök', 'Sarı', 'Boz', 'Ula', 'Or', 'Tur', 'Bar', 'Kıp', 'Tar', 'Bul'],
    placeRoot: ['kum', 'göl', 'su', 'dağ', 'tay', 'bal', 'yar', ''],
    citySuf: ['balık', 'ordu', 'kurgan', 'saray', 'kent'],
    castleSuf: ['kurgan', 'kermen', 'taş', 'kağan', 'çit'],
    villageSuf: ['aul', 'oba', 'yurt', 'çayır', 'kışlak', 'su'],
    realmSuf: ['orda', 'hanlık', 'ulus', 'eli', 'kağanlık'],
  },
  maritime: {
    personPre: ['Mar', 'Lor', 'Dar', 'Enr', 'Mat', 'Aur', 'Gio', 'Nic', 'Ces', 'Fab', 'Isa', 'Giu', 'Luc', 'Val'],
    personRoot: ['co', 'enzo', 'io', 'ico', 'teo', 'elio', 'vanni', 'olò', 'are', 'io', 'bella', 'lia', 'ia', 'erio'],
    personSuf: ['', '', 'ini', 'o'],
    dynPre: ['Ors', 'Med', 'Vis', 'Spin', 'Dor', 'Cont', 'Mor', 'Fosc', 'Grim', 'Ven', 'Cast', 'Bel'],
    dynSuf: ['ini', 'ici', 'conti', 'ola', 'ia', 'arini', 'osini', 'ari', 'aldi', 'monte'],
    placePre: ['Ser', 'Mar', 'Vel', 'Por', 'Lag', 'Mon', 'Ver', 'Gen', 'Rav', 'Fior', 'Amal', 'Sal', 'Cor', 'Pal'],
    placeRoot: ['en', 'to', 'al', 'ri', 'on', 'es', 'vi', ''],
    citySuf: ['porto', 'venna', 'polia', 'monte', 'mare', 'nova'],
    castleSuf: ['rocca', 'forte', 'torre', 'guardia', 'castel'],
    villageSuf: ['villa', 'borgo', 'valle', 'campo', 'lido', 'cala'],
    realmSuf: ['ia', 'enza', 'ona', 'mar', 'republica'],
  },
  nordic: {
    personPre: ['Rag', 'Bjo', 'Har', 'Sig', 'Lei', 'Tor', 'Eri', 'Sve', 'Haa', 'Ol', 'Ast', 'Fre', 'Gun', 'Ulf'],
    personRoot: ['nar', 'rn', 'ald', 'urd', 'f', 'vald', 'k', 'n', 'kon', 'af', 'rid', 'ya', 'nar', 'rik'],
    personSuf: ['', '', 'sson', 'dotter', 'brand'],
    dynPre: ['Iron', 'Frost', 'Storm', 'Wolf', 'Raven', 'Bear', 'Skjold', 'Hrafn', 'Jotun', 'Varg'],
    dynSuf: ['beard', 'shield', 'born', 'firth', 'son', 'blade', 'fang'],
    placePre: ['Skag', 'Fjord', 'Hrafn', 'Val', 'Mid', 'As', 'Vester', 'Oster', 'Sol', 'Jarn', 'Drak', 'Nor'],
    placeRoot: ['a', 'er', 'heim', 'vik', 'lund', 'skov', ''],
    citySuf: ['vik', 'borg', 'fjord', 'havn', 'stad', 'gard'],
    castleSuf: ['borg', 'stein', 'hall', 'berg', 'hold'],
    villageSuf: ['by', 'thorpe', 'ness', 'dal', 'holm', 'lund'],
    realmSuf: ['mark', 'land', 'heim', 'rike', 'gaard'],
  },
  desert: {
    personPre: ['Sal', 'Tar', 'Zay', 'Kal', 'Nas', 'Ras', 'Far', 'Am', 'Ham', 'Mal', 'Yas', 'Zar', 'Lay', 'Sam'],
    personRoot: ['ah', 'iq', 'd', 'id', 'ir', 'hid', 'is', 'ir', 'za', 'ik', 'in', 'a', 'la', 'ira'],
    personSuf: ['', '', 'din', 'ullah', 'mir'],
    dynPre: ['Al-Mans', 'Al-Rash', 'Al-Zah', 'Banu', 'Qura', 'Zayy', 'Safav', 'Ayyub', 'Fatim', 'Ghaz'],
    dynSuf: ['ur', 'id', 'ir', 'ad', 'ish', 'ani'],
    placePre: ['Qas', 'Mad', 'Dar', 'Ain', 'Wad', 'Jeb', 'Sah', 'Bag', 'Sam', 'Pal', 'Kai', 'Fez', 'Mar', 'Shir'],
    placeRoot: ['r', 'ar', 'al', 'el', 'ra', 'az', ''],
    citySuf: ['abad', 'shahr', 'qasr', 'medina', 'oasis', 'azar'],
    castleSuf: ['qala', 'ribat', 'hisn', 'burj', 'qasr'],
    villageSuf: ['kafar', 'wadi', 'ain', 'dar', 'bayt', 'nakhil'],
    realmSuf: ['stan', 'iyya', 'at', 'emir', 'abad'],
  },
  imperial: {
    personPre: ['Au', 'Con', 'Jus', 'Bas', 'Ale', 'Leo', 'The', 'Nic', 'Rom', 'Val', 'Mar', 'Cas', 'Hel', 'Iri'],
    personRoot: ['relian', 'stantin', 'tinian', 'il', 'xios', 'n', 'odor', 'ephor', 'anos', 'ens', 'cellus', 'sian', 'ena', 'ne'],
    personSuf: ['', '', 'os', 'ius', 'as'],
    dynPre: ['Komn', 'Palai', 'Douk', 'Phok', 'Lask', 'Angel', 'Flav', 'Claud', 'Jul', 'Aurel'],
    dynSuf: ['enos', 'ologos', 'as', 'is', 'ianos', 'ius'],
    placePre: ['Theo', 'Cons', 'Adr', 'Nic', 'Ant', 'Chry', 'Her', 'Phil', 'Ephe', 'Smyr', 'Tess', 'Cor'],
    placeRoot: ['do', 'tan', 'ia', 'ae', 'io', 'so', 'ac', ''],
    citySuf: ['polis', 'ople', 'sia', 'cea', 'rium', 'dora'],
    castleSuf: ['kastron', 'pyrgo', 'fort', 'claustra', 'mon'],
    villageSuf: ['chorion', 'kome', 'vicus', 'villa', 'agros'],
    realmSuf: ['ia', 'ion', 'polis', 'archia', 'ium'],
  },
  eastern: {
    personPre: ['Wei', 'Zha', 'Li', 'Chen', 'Jin', 'Han', 'Xua', 'Qi', 'Ren', 'Yu', 'Mei', 'Lin', 'Hua', 'Shu'],
    personRoot: ['', 'ng', 'n', 'wu', 'long', 'ming', 'feng', 'an', 'ze', 'hao', 'lian', 'yue', 'yan', 'qing'],
    personSuf: ['', '', 'wei', 'jun', 'shan'],
    dynPre: ['Tang', 'Song', 'Ming', 'Qing', 'Han', 'Zhou', 'Qin', 'Wei', 'Liang', 'Zhao', 'Jin', 'Yuan'],
    dynSuf: ['', 'shi', 'shan', 'hai', 'long'],
    placePre: ['Chang', 'Luo', 'Jian', 'Hang', 'Su', 'Nanj', 'Beij', 'Xi', 'Cheng', 'Yang', 'Tai', 'Qing', 'Yun', 'Gu'],
    placeRoot: ['an', 'yang', 'g', 'zhou', 'ing', 'du', 'ping', ''],
    citySuf: ['jing', 'zhou', 'fu', 'cheng', 'du', 'hai'],
    castleSuf: ['guan', 'bao', 'zhen', 'shan', 'cheng'],
    villageSuf: ['cun', 'zhuang', 'tun', 'xi', 'he', 'lin'],
    realmSuf: ['guo', 'chao', 'zhou', 'di', 'shan'],
  },
};

function cap(s: string): string {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Generate an authentic culture-specific name deterministically using the provided Rng. */
export function generateName(culture: CultureId, kind: NameKind, rng: Rng): string {
  const lex = LEXICON[culture] ?? LEXICON.feudal;
  if (kind === 'person') {
    const pre = rng.pick(lex.personPre);
    const root = rng.pick(lex.personRoot);
    const suf = rng.chance(0.25) ? rng.pick(lex.personSuf) : '';
    return cap(pre + root + suf);
  }
  if (kind === 'dynasty') {
    return cap(rng.pick(lex.dynPre) + rng.pick(lex.dynSuf));
  }
  const pre = rng.pick(lex.placePre);
  const root = rng.chance(0.55) ? rng.pick(lex.placeRoot) : '';
  const sufList =
    kind === 'city' ? lex.citySuf
      : kind === 'castle' ? lex.castleSuf
        : kind === 'village' ? lex.villageSuf
          : kind === 'realm' ? lex.realmSuf
            : [...lex.villageSuf, ...lex.citySuf];
  let name = pre + root + rng.pick(sufList);
  // Collapse awkward triple letters
  name = name.replace(/(.)\1\1+/g, '$1$1');
  return cap(name);
}

/** Roll a fresh random name using Math.random() for UI dice-roll buttons. */
export function rollName(culture: CultureId, kind: NameKind): string {
  const seed = ((Math.random() * 0x7fffffff) | 0) ^ (Date.now() & 0xfffffff);
  return generateName(culture, kind, new Rng(seed || 12345));
}
