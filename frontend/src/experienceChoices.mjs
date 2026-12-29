// Shared approved choices from the site's existing Common Cocktails menu and Signature Cocktails images (1–8.png).
export const cocktailCategories = [
  {
    "category": "Vodka Cocktails",
    "names": [
      "Lychee Martini",
      "Sex on the Beach",
      "Apple Martini",
      "Cosmopolitan (Cosmo)",
      "Lemon Drop (Martini / Shot)",
      "Kamikaze (Vodka Margarita)",
      "Moscow Mule",
      "Blue Lagoon"
    ]
  },
  {
    "category": "Tequila Cocktails",
    "names": [
      "Margarita",
      "Paloma",
      "Tequila Sunset",
      "Tequila Sunrise"
    ]
  },
  {
    "category": "Rum Cocktails",
    "names": [
      "Daiquiri",
      "Rum Punch",
      "Mai-Tai",
      "Mojito"
    ]
  },
  {
    "category": "Gin Cocktails",
    "names": [
      "Gimlet",
      "French 75",
      "Tom Collins",
      "Gin N’ Tonic",
      "Negroni"
    ]
  },
  {
    "category": "Whiskey & Cognac Cocktails",
    "names": [
      "French Connection",
      "Sidecar (Cognac Lemon Drop)",
      "Incredible Hulk",
      "Manhattan",
      "Lynchburg Lemon",
      "Green Tea Shot",
      "Old Fashion"
    ]
  }
];
cocktailCategories.push({ category: "Ready Signature Cocktails", names: ["Golden Orchid", "Robinhood", "Pink Dragon", "Forbidden Fruit", "Henny Passion", "Purple Flower", "Ly-Coco", "Henny Gyal"] });
export const cocktailNames = cocktailCategories.flatMap(group => group.names);
export const hookahFlavors = ['Love 66'];

export const hasHookah = addons => (Array.isArray(addons) ? addons : [addons]).some(addon => {
  const values = typeof addon === 'string' ? [addon] : [addon?.key, addon?.name, addon?.label, addon?.title, addon?.itemName];
  return values.some(value => /^(?:hookah|hookah with refills)(?:\s+x\d+)?$/i.test(String(value || '').trim()));
});

export function validateExperienceChoices({ cocktails, hookahFlavor, addons, sessionMode } = {}, count = 0) {
  if (count && (!Array.isArray(cocktails) || cocktails.length !== count ||
    new Set(cocktails).size !== count || cocktails.some(name => !cocktailNames.includes(name)))) {
    throw new Error('Please choose exactly ' + count + ' different cocktail' + (count === 1 ? '' : 's') + ' from the menu.');
  }
  if (hasHookah(addons)) {
    if (sessionMode === 'virtual') throw new Error('Hookah is not available for virtual sessions.');
    if (!hookahFlavors.includes(hookahFlavor)) throw new Error('Please select your hookah flavor.');
  }
  return { cocktails: count ? cocktails : [], hookahFlavor: hasHookah(addons) ? hookahFlavor : null };
}
