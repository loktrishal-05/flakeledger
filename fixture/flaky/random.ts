import { shuffled } from '../rng.ts';

export function search(query: string, random: () => number) {
  const titles = ['Blue sky', 'Blue sea', 'Sunset'];
  return shuffled(titles.filter(title => title.includes(query)), random);
}
