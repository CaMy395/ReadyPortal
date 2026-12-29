import React from 'react';
import { cocktailCategories, hookahFlavors } from '../../experienceChoices.mjs';

export function CocktailChoices({ count, value, onChange }) {
  const selected = Array.from({ length: count }, (_, i) => value[i] || '');
  return <fieldset style={{ margin: '12px 0', padding: 12, minWidth: 0 }}>
    <legend>{count === 1 ? 'Choose your cocktail' : 'Choose exactly 3 cocktails'}</legend>
    <p>{count === 1 ? 'Choose one cocktail for the group.' : 'Choose three different cocktails for the group.'}</p>
    {selected.map((current, index) => <label key={index} style={{display:'block', marginBottom: 8}}>
      Cocktail {index + 1} *
      <select required value={current} onChange={e => onChange(selected.map((name, i) => i === index ? e.target.value : name))}>
        <option value="">Select a cocktail</option>
        {cocktailCategories.map(group => <optgroup key={group.category} label={group.category}>
          {group.names.filter(name => name === current || !selected.includes(name)).map(name => <option key={name} value={name}>{name}</option>)}
        </optgroup>)}
      </select>
    </label>)}
  </fieldset>;
}

export function HookahChoice({ value, onChange }) {
  return <label style={{display:'block', margin:'12px 0'}}>Hookah flavor *
    <select required value={value} onChange={e => onChange(e.target.value)}>
      <option value="">Choose a flavor</option>
      {hookahFlavors.map(name => <option key={name} value={name}>{name}</option>)}
    </select>
  </label>;
}
