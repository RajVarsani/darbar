// standard Slack shortcodes as unicode; a workspace's custom emoji stay as :name:
const E = new Map<string, string>(Object.entries({
  '+1': '👍', thumbsup: '👍', '-1': '👎', thumbsdown: '👎', ok_hand: '👌', clap: '👏', raised_hands: '🙌', pray: '🙏', muscle: '💪', wave: '👋',
  point_up: '☝️', point_right: '👉', point_left: '👈', point_down: '👇', v: '✌️', crossed_fingers: '🤞', handshake: '🤝', heart_hands: '🫶', writing_hand: '✍️', eyes: '👀',
  heart: '❤️', orange_heart: '🧡', yellow_heart: '💛', green_heart: '💚', blue_heart: '💙', purple_heart: '💜', black_heart: '🖤', white_heart: '🤍', broken_heart: '💔', sparkling_heart: '💖',
  smile: '😄', smiley: '😃', grinning: '😀', grin: '😁', laughing: '😆', satisfied: '😆', joy: '😂', rolling_on_the_floor_laughing: '🤣', sweat_smile: '😅', slightly_smiling_face: '🙂',
  upside_down_face: '🙃', wink: '😉', blush: '😊', innocent: '😇', heart_eyes: '😍', star_struck: '🤩', kissing_heart: '😘', yum: '😋', stuck_out_tongue: '😛', sunglasses: '😎',
  nerd_face: '🤓', thinking_face: '🤔', thinking: '🤔', face_with_monocle: '🧐', neutral_face: '😐', expressionless: '😑', no_mouth: '😶', smirk: '😏', unamused: '😒', face_with_rolling_eyes: '🙄',
  grimacing: '😬', relieved: '😌', pensive: '😔', sleepy: '😪', sleeping: '😴', mask: '😷', exploding_head: '🤯', cowboy_hat_face: '🤠', partying_face: '🥳', confused: '😕',
  worried: '😟', slightly_frowning_face: '🙁', open_mouth: '😮', hushed: '😯', astonished: '😲', flushed: '😳', pleading_face: '🥺', cry: '😢', sob: '😭', scream: '😱',
  confounded: '😖', disappointed: '😞', sweat: '😓', weary: '😩', tired_face: '😫', rage: '😡', angry: '😠', skull: '💀', poop: '💩', hankey: '💩',
  clown_face: '🤡', ghost: '👻', alien: '👽', robot_face: '🤖', robot: '🤖', see_no_evil: '🙈', hear_no_evil: '🙉', speak_no_evil: '🙊', zany_face: '🤪', saluting_face: '🫡',
  melting_face: '🫠', face_palm: '🤦', facepalm: '🤦', shrug: '🤷', man_shrugging: '🤷‍♂️', woman_shrugging: '🤷‍♀️', man_facepalming: '🤦‍♂️', woman_facepalming: '🤦‍♀️', raising_hand: '🙋', bow: '🙇',
  white_check_mark: '✅', heavy_check_mark: '✔️', ballot_box_with_check: '☑️', x: '❌', negative_squared_cross_mark: '❎', heavy_multiplication_x: '✖️', warning: '⚠️', no_entry: '⛔', no_entry_sign: '🚫', exclamation: '❗',
  question: '❓', grey_question: '❔', bangbang: '‼️', interrobang: '⁉️', heavy_plus_sign: '➕', heavy_minus_sign: '➖', red_circle: '🔴', large_green_circle: '🟢', large_yellow_circle: '🟡', large_blue_circle: '🔵',
  large_orange_circle: '🟠', white_circle: '⚪', black_circle: '⚫', rotating_light: '🚨', fire: '🔥', sparkles: '✨', star: '⭐', star2: '🌟', zap: '⚡', boom: '💥',
  tada: '🎉', confetti_ball: '🎊', balloon: '🎈', gift: '🎁', trophy: '🏆', medal: '🏅', first_place_medal: '🥇', rocket: '🚀', airplane: '✈️', hourglass: '⌛',
  hourglass_flowing_sand: '⏳', alarm_clock: '⏰', stopwatch: '⏱️', calendar: '📆', date: '📅', spiral_calendar_pad: '🗓️', memo: '📝', pencil: '📝', pencil2: '✏️', page_facing_up: '📄',
  clipboard: '📋', pushpin: '📌', round_pushpin: '📍', paperclip: '📎', link: '🔗', lock: '🔒', unlock: '🔓', key: '🔑', mag: '🔍', mag_right: '🔎',
  bulb: '💡', gear: '⚙️', wrench: '🔧', hammer: '🔨', hammer_and_wrench: '🛠️', tools: '🛠️', package: '📦', inbox_tray: '📥', outbox_tray: '📤', email: '📧',
  envelope: '✉️', bell: '🔔', no_bell: '🔕', loudspeaker: '📢', mega: '📣', speech_balloon: '💬', thought_balloon: '💭', thread: '🧵', floppy_disk: '💾', computer: '💻',
  desktop_computer: '🖥️', iphone: '📱', chart_with_upwards_trend: '📈', chart_with_downwards_trend: '📉', bar_chart: '📊', moneybag: '💰', dollar: '💵', pound: '💷', credit_card: '💳', bank: '🏦',
  books: '📚', book: '📖', bookmark: '🔖', label: '🏷️', file_folder: '📁', open_file_folder: '📂', card_index_dividers: '🗂️', wastebasket: '🗑️', recycle: '♻️', construction: '🚧',
  bug: '🐛', beetle: '🪲', snail: '🐌', turtle: '🐢', dog: '🐶', cat: '🐱', unicorn_face: '🦄', hatched_chick: '🐥', hatching_chick: '🐣', monkey: '🐒',
  coffee: '☕', tea: '🍵', beer: '🍺', beers: '🍻', pizza: '🍕', cake: '🍰', birthday: '🎂', cookie: '🍪', doughnut: '🍩', popcorn: '🍿',
  sun_with_face: '🌞', sunny: '☀️', cloud: '☁️', rainbow: '🌈', snowflake: '❄️', umbrella: '☔', earth_africa: '🌍', globe_with_meridians: '🌐', seedling: '🌱', herb: '🌿',
  '100': '💯', arrow_right: '➡️', arrow_left: '⬅️', arrow_up: '⬆️', arrow_down: '⬇️', arrows_counterclockwise: '🔄', repeat: '🔁', leftwards_arrow_with_hook: '↩️', arrow_heading_up: '⤴️', new: '🆕',
  ok: '🆗', cool: '🆒', free: '🆓', sos: '🆘', information_source: 'ℹ️', eight_spoked_asterisk: '✳️', pick: '⛏️', crown: '👑', gem: '💎', dart: '🎯',
  crystal_ball: '🔮', jigsaw: '🧩', test_tube: '🧪', microscope: '🔬', telescope: '🔭', satellite: '📡', battery: '🔋', electric_plug: '🔌', movie_camera: '🎥', camera: '📷',
  headphones: '🎧', microphone: '🎤', musical_note: '🎵', notes: '🎶', video_game: '🎮', checkered_flag: '🏁', triangular_flag_on_post: '🚩', white_flag: '🏳️', flag_gb: '🇬🇧', flag_in: '🇮🇳',
  red_car: '🚗', bus: '🚌', train: '🚆', ship: '🚢', house: '🏠', office: '🏢', man_technologist: '👨‍💻', woman_technologist: '👩‍💻', technologist: '🧑‍💻', brain: '🧠',
  eye: '👁️', lips: '👄', ear: '👂', nose: '👃', footprints: '👣', zzz: '💤', dash: '💨', sweat_drops: '💦', droplet: '💧', ocean: '🌊',
  one: '1️⃣', two: '2️⃣', three: '3️⃣', four: '4️⃣', five: '5️⃣', six: '6️⃣', seven: '7️⃣', eight: '8️⃣', nine: '9️⃣', keycap_ten: '🔟',
  slightly_smiling: '🙂', simple_smile: '🙂', relaxed: '☺️', hugging_face: '🤗', hugs: '🤗', shushing_face: '🤫', lying_face: '🤥', money_mouth_face: '🤑', nauseated_face: '🤢', hot_face: '🥵',
  cold_face: '🥶', woozy_face: '🥴', dizzy_face: '😵', disguised_face: '🥸', smiling_face_with_tear: '🥲', face_holding_back_tears: '🥹', dotted_line_face: '🫥', handshake_tone: '🤝', ballot_box: '🗳️', soon: '🔜',
}));

const TONE = new Map<string, string>(Object.entries({ 'skin-tone-2': '🏻', 'skin-tone-3': '🏼', 'skin-tone-4': '🏽', 'skin-tone-5': '🏾', 'skin-tone-6': '🏿' }));

export function emoji(name: string): string | null {
  const [base = '', tone = ''] = name.split('::');
  const glyph = E.get(base);
  if (typeof glyph !== 'string') return null;
  const skin = TONE.get(tone);
  return typeof skin === 'string' ? glyph + skin : glyph;
}

// every standard shortcode, for the : picker
export const EMOJI_NAMES: string[] = [...E.keys()];
