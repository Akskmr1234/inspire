import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@/i18n';
import { setMatchingMedia } from '@/test/setup';
import { renderPage } from '@/test/renderPage';
import { useSettings } from '@/stores/settings';

/*
  A new customer starts in the country most of the firm's customers are in, and while
  none of them says, in the one the firm itself trades in.
*/

const { customers } = vi.hoisted(() => ({ customers: [] as object[] }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();

  return {
    ...actual,
    request: (path: string) => {
      if (path.startsWith('/sales/customers')) return Promise.resolve([...customers]);
      if (path.includes('countries')) {
        return Promise.resolve([
          { code: 'IN', name: 'India', currencyCode: 'INR', isActive: true },
          { code: 'QA', name: 'Qatar', currencyCode: 'QAR', isActive: true },
        ]);
      }
      return Promise.resolve([]);
    },
  };
});

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { CustomersPage } = await import('@/pages/CustomersPage');

const customer = (code: string, countryCode: string | null): object => ({
  customerId: code,
  code,
  name: `Customer ${code}`,
  nameArabic: null,
  contact: {
    mobileNumber: null,
    phone: null,
    email: null,
    addressLine1: null,
    addressLine2: null,
  },
  terms: { creditLimit: null, creditDays: 30, isBillWise: true },
  taxDetails: { registrationNumber: null, stateCode: null },
  currency: 'QAR',
  openingBalance: 0,
  openingSide: 1,
  isActive: true,
  isPrimary: false,
  profile: {
    city: null,
    pinCode: null,
    website: null,
    fax: null,
    contactPerson: null,
    gstNumber: null,
    tinNumber: null,
    cstNumber: null,
    countryCode,
    areaId: null,
    routeId: null,
    sendsSms: false,
  },
});

afterEach(() => {
  cleanup();
  customers.length = 0;
  useSettings.setState({ sync: 'local' });
  useSettings.getState().reset();
});

async function countryOfANewCustomer(): Promise<string> {
  setMatchingMedia();
  useSettings.setState({ sync: 'local', country: 'QA' });
  renderPage(<CustomersPage />);
  // The list first: where its customers are is what the window goes by.
  if (customers.length > 0) await screen.findByText('Customer C1');

  fireEvent.click(await screen.findByRole('button', { name: 'New customer' }));
  const box = within(await screen.findByRole('dialog')).getByLabelText(
    'Country',
  ) as HTMLInputElement;
  await waitFor(() => expect(box.value).not.toBe(''));
  return box.value;
}

it('starts a first customer in the country the firm trades in', async () => {
  expect(await countryOfANewCustomer()).toBe('Qatar');
});

it('goes by the customers once some of them say where they are', async () => {
  customers.push(customer('C1', 'IN'), customer('C2', 'IN'), customer('C3', null));
  expect(await countryOfANewCustomer()).toBe('India');
});
