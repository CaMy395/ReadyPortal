import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { AddonsPicker } from './IntakeForm';
jest.mock('./ChatBox', () => () => null);

test('kids rentals can be added together with quantities for intake', () => {
  const save = jest.fn();
  function Picker() {
    const [items, setItems] = React.useState([]);
    return <AddonsPicker addons={items} setAddons={next => { save(next); setItems(next); }} />;
  }
  render(<Picker />);
  const options = within(screen.getByRole('group', { name: 'Kids’ Party Add-ons' })).getAllByRole('option');
  const names = ['Bounce House', 'Bounce House - Slide', 'Popcorn Machine', 'Cotton Candy Machine', 'Snow Cone Machine'];
  expect(options.map(o => o.textContent)).toEqual(names);
  options.forEach(option => {
    fireEvent.change(screen.getByLabelText('Staff or add-on'), {target:{value:option.value}});
    fireEvent.change(screen.getAllByRole('spinbutton')[0], {target:{value:'2'}});
    fireEvent.click(screen.getByRole('button', {name:'Add'}));
  });
  expect(save.mock.calls[4][0].map(({name,qty}) => [name,qty])).toEqual(names.map(name => [name,2]));
});
