/* More colours for every animal. Load after lib/rabbit.js and animals/*.js. Only here, not in source/: there every coat is a button on the website.
 *   CatColours = { cat: ['black', ...], dog: [...], ... }: coat names in the order to show them; CatNames = { cat: 'Cat', ... }
 *   The animals of animals/*.js bring all their coats themselves, each with `colour`; their spec has `label` (the name) and `print` (see paws.js).
 *   CatGroups = { Cats: ['cat', ...], ... }: how the picker lays them out. CatNoun(animal): 'cat' for every breed of cat, for use in a sentence.
 *   Every coat in CatRig.COATS also has `colour` ('Grey') and `swatch` (a CSS background).
 *   The shorthair's coats have `tabby`, the stripe colour that goes with the fur; Settings turns `stripe` on and off.
 *   `outline`: a coat as pale as the sticker outline has a darker one, or it is lost on a white page. */
const CatNames = { cat: 'Shorthair', dog: 'Dog', pug: 'Pug', dachshund: 'Dachshund', hamster: 'Hamster', rabbit: 'Rabbit' };
const CatGroups = { Cats: ['cat', 'mainecoon', 'siamese'], Dogs: ['dog', 'pug', 'dachshund'], Spiders: ['jumping', 'tarantula', 'widow'], 'Small pets': ['hamster', 'mouse', 'rabbit'] };
const CatNoun = (a) => CatGroups.Cats.includes(a) ? 'cat' : CatGroups.Spiders.includes(a) ? 'spider' : CatNames[a].toLowerCase();
const CatColours = (() => {
  const C = CatRig.COATS, W = [255, 255, 255], PALE = '#A79E92', all = {
    cat: {
      black: 'Black', orange: 'Orange',
      'cat-grey': ['Grey', { fur: '#8B949F', rim: '#626B76', eye: '#F6E7A6', lid: '#2B3037', pupil: '#14171B', spin: [W, [84, 92, 103]], mouth: '#7A1E2A' }],
      'cat-white': ['White', { fur: '#F7F4EE', rim: '#B5ADA2', eye: '#5FA3CF', lid: '#4A443D', pupil: '#14202B', spin: [[92, 86, 78], [214, 208, 199]], outline: PALE }],
      'cat-cream': ['Cream', { fur: '#E9D3B0', rim: '#B08D61', eye: '#4E9BD0', lid: '#4B3220', pupil: '#14202B', spin: [W, [150, 116, 74]] }],
      'cat-brown': ['Brown', { fur: '#8E6A4B', rim: '#4E3524', eye: '#E9D27A', lid: '#24150B', pupil: '#160D07', spin: [W, [78, 53, 36]], stripe: '#5B3E2A' }],
    },
    dog: {
      dog: 'Brown',
      'dog-golden': ['Golden', { fur: '#DDA657', rim: '#A66F28', ear: '#B9792F', tan: '#F8E3BC', spin: [W, [150, 98, 34]] }],
      'dog-black': ['Black and tan', { fur: '#2B2725', rim: '#5A504A', ear: '#151312', tan: '#C9853F', lid: '#EFCB99', spin: [W, [92, 82, 76]] }],
      'dog-white': ['White', { fur: '#F7F3EC', rim: '#B5ABA0', ear: '#9A6A45', tan: '#E6D8C6', spin: [[92, 84, 76], [214, 206, 196]], outline: PALE }],
      'dog-grey': ['Grey', { fur: '#8E959D', rim: '#59616A', ear: '#59616A', tan: '#E6E8EA', spin: [W, [78, 86, 95]] }],
      'dog-red': ['Red', { fur: '#B5562B', rim: '#78320F', ear: '#78320F', tan: '#F5DDBE', spin: [W, [110, 46, 16]] }],
    },
    pug: {
      pug: 'Fawn',
      'pug-black': ['Black', { fur: '#2A2726', rim: '#5B5450', tan: '#121110', ear: '#121110', lid: '#D9C9B4', nose: '#4A4441', spin: [W, [92, 86, 82]] }],
      'pug-apricot': ['Apricot', { fur: '#E3A868', rim: '#4A3024', tan: '#4A3024', ear: '#4A3024', spin: [W, [150, 96, 44]] }],
      'pug-silver': ['Silver', { fur: '#B9B9B6', rim: '#3B3B3D', tan: '#3B3B3D', ear: '#3B3B3D', spin: [W, [96, 96, 98]] }],
      'pug-chocolate': ['Chocolate', { fur: '#7A5440', rim: '#3A231A', tan: '#3A231A', ear: '#3A231A', spin: [W, [58, 35, 26]] }],
    },
    dachshund: {
      dachshund: 'Black and tan',
      'dachshund-red': ['Red', { fur: '#A9532A', rim: '#6E2F12', ear: '#7C3716', tan: '#D98B4F', lid: '#2B1509', spin: [W, [100, 42, 16]] }],
      'dachshund-chocolate': ['Chocolate and tan', { fur: '#5C3A29', rim: '#8A614A', ear: '#3F2519', tan: '#CB8F55', spin: [W, [130, 92, 70]] }],
      'dachshund-cream': ['Cream', { fur: '#E6CDA3', rim: '#AD8A58', ear: '#C79F68', tan: '#F6E8CE', lid: '#3A2414', spin: [W, [150, 116, 70]] }],
      'dachshund-grey': ['Blue and tan', { fur: '#69727D', rim: '#434A54', ear: '#4A525C', tan: '#D6A772', lid: '#1B1F24', spin: [W, [58, 65, 74]] }],
    },
    hamster: {
      hamster: 'Golden',
      'hamster-grey': ['Grey', { fur: '#A3A6AC', rim: '#7D8189', cream: '#F1F1EF', lid: '#2E343C', spin: [W, [92, 97, 106]] }],
      'hamster-white': ['White', { fur: '#F7F3EC', rim: '#C2B8AC', cream: '#FFFFFF', lid: '#4A443D', eye: '#D9CFC3', spin: [[92, 84, 76], [214, 206, 196]], outline: PALE }],
      'hamster-brown': ['Brown', { fur: '#A5714A', rim: '#7C5030', cream: '#F7E4CB', lid: '#2B1509', spin: [W, [104, 66, 38]] }],
      'hamster-black': ['Black', { fur: '#35302F', rim: '#5E5652', cream: '#CFC7BF', lid: '#E9DCCB', spin: [W, [96, 88, 84]] }],
    },
    rabbit: {
      rabbit: 'Grey',
      'rabbit-white': ['White', { fur: '#F7F4F0', rim: '#B9B1A8', light: '#FFFFFF', lid: '#4A443D', eye: '#D9D2CA', spin: [[92, 86, 80], [214, 208, 200]], outline: PALE }],
      'rabbit-brown': ['Brown', { fur: '#A67C58', rim: '#7A5637', light: '#F3E5D2', lid: '#2B1A0E', spin: [W, [104, 72, 46]] }],
      'rabbit-black': ['Black', { fur: '#302E30', rim: '#5D595D', light: '#8F8A8F', lid: '#E3DCD6', spin: [W, [96, 92, 96]] }],
      'rabbit-cream': ['Cream', { fur: '#EBCFA4', rim: '#BE9A67', light: '#FFF6E6', lid: '#4A3019', spin: [W, [156, 120, 72]] }],
    },
  }, names = {};
  for (const [animal, coats] of Object.entries(all)) {
    const own = C[Object.keys(coats)[0]];
    names[animal] = Object.keys(coats);
    for (const [name, c] of Object.entries(coats)) {
      if (Array.isArray(c)) C[name] = { ...own, animal, label: `${CatNames[animal]}, ${c[0].toLowerCase()}`, ...c[1] };
      C[name].colour = Array.isArray(c) ? c[0] : c; C[name].swatch = C[name].fur;
    }
  }
  for (const n of names.cat) C[n].tabby = C[n].stripe || C[n].rim;
  for (const [a, sp] of Object.entries(CatRig.ANIMALS)) if (!names[a]) {
    CatNames[a] = sp.label; names[a] = Object.keys(sp.coats);
    for (const n of names[a]) C[n].swatch ||= C[n].fur;
  }
  for (const g in CatGroups) CatGroups[g] = CatGroups[g].filter((a) => names[a]);
  const { draw, COLORS } = CatRig, usual = COLORS.sticker;
  CatRig.draw = (ctx, pose, o = {}) => { COLORS.sticker = (C[o.coat] || C[CatRig.coat]).outline || usual; try { return draw(ctx, pose, o); } finally { COLORS.sticker = usual; } };
  return names;
})();
