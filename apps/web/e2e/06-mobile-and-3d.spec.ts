import { expect, request as pwRequest, test } from '@playwright/test';
import { API, LAYLA, SARA, STAFF_PASSWORD, expectNoHorizontalOverflow, patientSignIn, patientWithDoctorToday, staffSignIn } from './helpers';

/** E2E 6 / U08 / U14 — 3D odontogram, 2D fallback with the same findings, mobile layouts. */
test.describe('odontogram', () => {
  test('3D model renders and rotates; selection works with the tooth selector', async ({ page }) => {
    await staffSignIn(page, LAYLA);
    await page.goto('/doctor');
    await page.getByRole('link', { name: 'Patients' }).click();
    await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Maya Hassan' })).toBeVisible();
    // Open one of Maya's signed visits (read-only) to inspect the chart.
    await page.getByRole('list', { name: 'Patient timeline' }).getByRole('link', { name: 'Open visit', exact: true }).first().click();
    await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Dental chart/ }).click();
    await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '3D model' }).click();
    const canvas = page.locator('.odo3d__canvas canvas');
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    const box = (await canvas.boundingBox())!;
    expect(box.width).toBeGreaterThan(300);
    // Rotate by dragging, zoom, focus and reset — the view stays usable.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, { steps: 8 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.getByLabel('Selected tooth').selectOption('36');
    await page.getByRole('button', { name: 'Focus tooth 36' }).click();
    await page.getByRole('button', { name: 'Reset view' }).click();
    await expect(page.getByText(/3D view stopped working|not available/)).toHaveCount(0);
  });

  test('3D: clicking a surface picks tooth and surface for the entry; arrows move along the arch; roots toggle', async ({ page }) => {
    test.setTimeout(120_000);
    const patient = await patientWithDoctorToday(`Model Pick ${Date.now().toString().slice(-5)}`);
    await staffSignIn(page, LAYLA);
    await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
    await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Dental chart/ }).click();
    await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '3D model' }).click();
    const host = page.locator('.odo3d__canvas[data-ready="true"]');
    await expect(host).toBeVisible({ timeout: 30_000 });
    const triangles = async () => Number(await host.getAttribute('data-triangles'));

    // Roots (X-ray) add root and canal geometry to what is drawn.
    const crownsOnly = await triangles();
    expect(crownsOnly).toBeGreaterThan(10_000);
    await page.getByRole('button', { name: 'Show roots' }).click();
    await expect(page.getByRole('button', { name: 'Show roots' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(triangles).toBeGreaterThan(crownsOnly);
    await page.getByRole('button', { name: 'Show roots' }).click();

    // Centre the camera on tooth 11, start a surface condition on another tooth, then click the model.
    await page.getByLabel('Selected tooth').selectOption('11');
    await page.getByRole('button', { name: 'Focus tooth 11' }).click();
    await page.getByLabel('Selected tooth').selectOption('41');
    await page.getByRole('button', { name: 'Caries', exact: true }).click();
    const canvas = page.locator('.odo3d__canvas canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    // Tooth 11 is centred. Its number label sits on the crown near the centre, and a click on a label picks the tooth
    // without a surface (by design), so probe a few points on the crown and use one where hovering names a surface twice
    // in a row (the camera has settled). Hovering names the tooth and surface under the pointer.
    const offsets: [number, number][] = [[0, 0], [0, -0.06], [0, -0.12], [-0.03, -0.08], [0.03, -0.08], [0, 0.1]];
    const surfaceHover = /^Tooth 11 · upper right incisor · \w+ surface/;
    let centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const read = async (x: number, y: number) => {
      await page.mouse.move(x, y + 1);
      await page.mouse.move(x, y);
      return (await page.locator('.odo3d__hint').textContent()) ?? '';
    };
    await expect
      .poll(async () => {
        for (const [dx, dy] of offsets) {
          const p = { x: box.x + box.width * (0.5 + dx), y: box.y + box.height * (0.5 + dy) };
          const first = await read(p.x, p.y);
          if (!surfaceHover.test(first)) continue;
          await page.waitForTimeout(150);
          if ((await read(p.x, p.y)) !== first) continue;
          centre = p;
          return first;
        }
        return 'no surface under any probe yet';
      })
      .toMatch(surfaceHover);
    await page.mouse.click(centre.x, centre.y);
    await expect(page.getByLabel('Selected tooth')).toHaveValue('11');
    await expect(page.getByRole('group', { name: 'Surfaces of tooth 11' }).locator('button[aria-pressed="true"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Add to chart' }).click();
    await expect(page.getByRole('heading', { name: 'Recorded this visit (1)' })).toBeVisible();
    await expect(page.locator('section.subcard').filter({ has: page.getByRole('heading', { name: 'Recorded this visit (1)' }) }).locator('.list__item')).toContainText(/Tooth 11.*Caries/);

    // Keyboard: the model is a focusable application; arrows walk the arch, Down crosses to the lower jaw.
    await page.locator('.odo3d__canvas').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByLabel('Selected tooth')).toHaveValue('21');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByLabel('Selected tooth')).toHaveValue(/^3[12]$/);
    await expect(page.getByText(/3D view stopped working|not available/)).toHaveCount(0);

    // At phone width the camera views move under the model in one row; nothing overflows sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    const lower = page.getByRole('group', { name: 'Camera view' }).getByRole('button', { name: 'Lower arch' });
    await lower.scrollIntoViewIfNeeded();
    const lowerBox = (await lower.boundingBox())!;
    const barBox = (await page.getByRole('group', { name: 'Camera view' }).boundingBox())!;
    expect(lowerBox.x + lowerBox.width).toBeLessThanOrEqual(Math.min(390, barBox.x + barBox.width) + 0.5); // not clipped by the bar
    await expectNoHorizontalOverflow(page);
  });

  test('without WebGL the 2D chart is used and keyboard selection works', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      // @ts-expect-error test override
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        return type.startsWith('webgl') ? null : original.call(this, type as '2d', ...(rest as []));
      };
    });
    await staffSignIn(page, LAYLA);
    await page.getByRole('link', { name: 'Patients' }).click();
    await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
    await page.getByRole('list', { name: 'Patient timeline' }).getByRole('link', { name: 'Open visit', exact: true }).first().click();
    await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Dental chart/ }).click();
    await expect(page.getByText('3D is not available on this device')).toBeVisible();
    const grid = page.getByRole('grid', { name: /Adult dental chart/ });
    await expect(grid).toBeVisible();
    await expect(grid.getByRole('button')).toHaveCount(32); // 32 adult FDI teeth
    await grid.getByRole('button', { name: /^Tooth 46/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(grid.getByRole('button', { name: /^Tooth 45/ })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(grid.getByRole('button', { name: /^Tooth 15/ })).toBeFocused();
  });
});

test.describe('mobile 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('public pages, booking and sign-in fit the screen', async ({ page }) => {
    for (const path of ['/', '/book', '/sign-in']) {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
    await page.goto('/');
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Book Appointment' })).toBeVisible();
  });

  test('reception and doctor work through the drawer menu', async ({ page }) => {
    await staffSignIn(page, SARA);
    for (const label of ['Calendar', 'Patients', 'Check-in', 'Follow-ups', 'Today']) {
      await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('navigation', { name: 'Reception desk navigation' }).getByRole('link', { name: label }).click();
      await expect(page.locator('main h1')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
    // On a phone, signing out, the theme and the language are in the drawer.
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden();
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await staffSignIn(page, LAYLA);
    await expectNoHorizontalOverflow(page);
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('navigation', { name: 'Doctor workspace navigation' }).getByRole('link', { name: 'Schedule' }).click();
    await expectNoHorizontalOverflow(page);
  });

  test('patient portal fits the screen', async ({ page, request }) => {
    // Reception links a fresh portal email to Nour Sameh (identity checked in person), then she signs in.
    const email = `nour.${Date.now()}@example.test`;
    const reception = await pwRequest.newContext();
    const h = { 'X-Requested-With': 'DentalClinic' };
    await reception.post(`${API}/api/auth/staff/login`, { headers: h, data: { email: SARA, password: STAFF_PASSWORD } });
    const nour = (await (await reception.get(`${API}/api/patients?q=Nour`)).json())[0].patient.id;
    expect((await reception.post(`${API}/api/patients/${nour}/portal-links`, { headers: h, data: { email, relationship: 'Self', identityConfirmed: true } })).status()).toBe(201);
    await patientSignIn(page, email);
    for (const label of ['Appointments', 'Care plan', 'Prescriptions', 'Profile']) {
      await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('navigation', { name: 'Patient portal navigation' }).getByRole('link', { name: label }).click();
      await expect(page.locator('main h1')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  });
});
