import type { Overview } from '../../data/business';
import { formatMoney } from '../../lib/money';

export interface AttentionItem {
  tone: 'danger' | 'warning' | 'info';
  text: string;
  to: string;
  action: string;
}

/** What waits for the manager, most urgent first: the list on the overview, and the bell on every other page. */
export function attentionItems(a: Overview['attention'], base: string, branchId = ''): AttentionItem[] {
  const stock = (filter: string) => {
    const query = new URLSearchParams({ stock: filter });
    if (branchId) query.set('branch', branchId);
    return `${base}/supplies?${query}`;
  };
  const all: (AttentionItem & { show: boolean })[] = [
    { show: a.equipmentOut > 0, tone: 'danger', text: `${a.equipmentOut} piece${a.equipmentOut === 1 ? '' : 's'} of equipment out of service`, to: `${base}/supplies?tab=equipment`, action: 'Equipment' },
    { show: a.stockExpired > 0, tone: 'danger', text: `${a.stockExpired} stock item${a.stockExpired === 1 ? '' : 's'} with expired batches to discard`, to: stock('expired'), action: 'Expired stock' },
    { show: a.unbilled > 0, tone: 'warning', text: `${a.unbilled} finished treatment${a.unbilled === 1 ? '' : 's'} not billed yet (${formatMoney(a.unbilledAmount)} at list price)`, to: `${base}/billing`, action: 'To bill' },
    { show: a.unpriced > 0, tone: 'warning', text: `${a.unpriced} treatment${a.unpriced === 1 ? '' : 's'} ${a.unpriced === 1 ? 'has' : 'have'} no price, so ${a.unpriced === 1 ? 'it' : 'they'} cannot be billed`, to: `${base}/settings`, action: 'Prices' },
    { show: a.lateInstallments > 0, tone: 'warning', text: `${a.lateInstallments} late installment${a.lateInstallments === 1 ? '' : 's'}, ${formatMoney(a.lateInstallmentsAmount)}`, to: `${base}/billing?tab=plans`, action: 'Installments' },
    { show: a.claimsToSend > 0, tone: 'info', text: `${a.claimsToSend} insurance claim${a.claimsToSend === 1 ? '' : 's'} to send`, to: `${base}/insurance?tab=toSend`, action: 'Claims' },
    { show: a.claimsLate > 0, tone: 'warning', text: `${a.claimsLate} insurer payment${a.claimsLate === 1 ? '' : 's'} late`, to: `${base}/insurance?tab=late`, action: 'Claims' },
    { show: a.labLate > 0, tone: 'warning', text: `${a.labLate} lab order${a.labLate === 1 ? '' : 's'} late`, to: `${base}/supplies?tab=lab`, action: 'Lab work' },
    { show: a.sporeTests > 0, tone: 'info', text: `${a.sporeTests} spore test result${a.sporeTests === 1 ? '' : 's'} to record`, to: `${base}/supplies?tab=sterilization`, action: 'Sterilisation' },
    { show: a.stockLow > 0, tone: 'info', text: `${a.stockLow} stock item${a.stockLow === 1 ? '' : 's'} running low`, to: stock('low'), action: 'Low stock' },
    { show: a.stockExpiring > 0, tone: 'info', text: `${a.stockExpiring} stock item${a.stockExpiring === 1 ? '' : 's'} expire${a.stockExpiring === 1 ? 's' : ''} within 60 days`, to: stock('expiring'), action: 'Expiring stock' },
    { show: a.equipmentService > 0, tone: 'info', text: `${a.equipmentService} service visit${a.equipmentService === 1 ? '' : 's'} due soon or overdue`, to: `${base}/supplies?tab=equipment`, action: 'Equipment' },
    { show: a.forgottenClockOuts > 0, tone: 'info', text: `${a.forgottenClockOuts} forgotten clock-out${a.forgottenClockOuts === 1 ? '' : 's'}`, to: `${base}/team-pay`, action: 'Hours' },
  ];
  return all.filter((i) => i.show);
}
