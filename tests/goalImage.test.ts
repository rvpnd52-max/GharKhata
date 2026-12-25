import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { GOAL_IMAGES, type GoalTheme } from '../src/types';
import { extractGoalImageQuery, isAllowedGoalImageUrl } from '../src/utils/goalImage';

test('extractGoalImageQuery maps popular Indian and global locations and items to crisp topics', () => {
  assert.equal(extractGoalImageQuery('Goa Family Trip 2027').query, 'Goa');
  assert.equal(extractGoalImageQuery('Dubai Vacation').query, 'Burj Khalifa');
  assert.equal(extractGoalImageQuery('Kashmir Honeymoon').query, 'Dal Lake');
  assert.equal(extractGoalImageQuery('Manali Tour').query, 'Manali, Himachal Pradesh');
  assert.equal(extractGoalImageQuery('Paris Holiday').query, 'Eiffel Tower');
  assert.equal(extractGoalImageQuery('Singapore Family Trip').query, 'Marina Bay Sands');
  assert.equal(extractGoalImageQuery('Agra Taj Mahal Visit').query, 'Taj Mahal');
  assert.equal(extractGoalImageQuery('Royal Enfield Classic 350').query, 'Royal Enfield Classic');
  assert.equal(extractGoalImageQuery('Buy New iPhone 17').query, 'IPhone');
  assert.equal(extractGoalImageQuery('Gold Jewellery Fund').query, 'Gold');
  assert.equal(extractGoalImageQuery('Wedding Savings').query, 'Hindu wedding');
});

test('extractGoalImageQuery maps generic theme funds to bundled local photography and strips fillers for custom places', () => {
  assert.equal(extractGoalImageQuery('Emergency Rainy Day Fund').useLocalTheme, 'emergency');
  assert.equal(extractGoalImageQuery('Diwali Festival Gifts').useLocalTheme, 'festival');
  assert.equal(extractGoalImageQuery('Kids College Education').useLocalTheme, 'education');
  assert.equal(extractGoalImageQuery('Home Renovation').useLocalTheme, 'home');

  assert.equal(extractGoalImageQuery('Gokarna Trip 2027').query, 'Gokarna');
  assert.equal(extractGoalImageQuery('Pondicherry Weekend Holiday').query, 'Pondicherry');
  assert.equal(extractGoalImageQuery('').query, null);
});

test('isAllowedGoalImageUrl allows only Wikimedia HTTPS and local asset paths', () => {
  assert.equal(
    isAllowedGoalImageUrl('https://thumb.wikimedia.org/wikipedia/commons/thumb/f/fc/BeachFun.jpg/960px-BeachFun.jpg'),
    true
  );
  assert.equal(
    isAllowedGoalImageUrl('https://upload.wikimedia.org/wikipedia/commons/f/fc/BeachFun.jpg'),
    true
  );
  assert.equal(isAllowedGoalImageUrl('/src/assets/images/goal_family_travel_1797673827873.jpg'), true);

  assert.equal(isAllowedGoalImageUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedGoalImageUrl('data:image/svg+xml,<svg/>'), false);
  assert.equal(isAllowedGoalImageUrl('http://upload.wikimedia.org/a.jpg'), false);
  assert.equal(isAllowedGoalImageUrl('https://evil.example/photo.jpg'), false);
  assert.equal(isAllowedGoalImageUrl('/src/assets/images/../../secret'), false);
});

test('GOAL_IMAGES defines existing local fallback images for all 5 goal themes', () => {
  const themes: GoalTheme[] = ['travel', 'home', 'emergency', 'education', 'festival'];
  for (const theme of themes) {
    const rel = GOAL_IMAGES[theme];
    assert.ok(rel && rel.startsWith('/src/assets/images/'), `Missing local fallback for ${theme}`);
    const full = path.join(process.cwd(), rel.slice(1));
    assert.equal(fs.existsSync(full), true, `Image file does not exist on disk: ${rel}`);
  }
});
