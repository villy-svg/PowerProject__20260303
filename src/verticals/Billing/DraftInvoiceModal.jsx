import React, { useState, useMemo } from 'react';

const createEmptyLineItem = () => ({
  rowId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  item_id: '',
  name: '',
  description: '',
  hsn_or_sac: '',
  quantity: 1,
  rate: 0,
  tax_id: '',
  tax_name: '',
  tax_percentage: 0,
});

const getTodayISO = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const addDaysISO = (isoDate, days) => {
  if (!isoDate || !Number.isFinite(days) || days <= 0) return isoDate;
  const date = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(date.getTime())) return isoDate;
  date.setDate(date.getDate() + days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const generateIdempotencyKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `zoho-draft-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const formatCurrency = (amount, currencyCode = 'INR') => {
  const num = Number(amount) || 0;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currencyCode || 'INR',
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currencyCode || 'INR'} ${num.toFixed(2)}`;
  }
};

const DraftInvoiceModal = ({
  customers = [],
  items = [],
  taxes = [],
  submitting = false,
  onSubmit,
  onClose,
}) => {
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(getTodayISO);
  const [dueDate, setDueDate] = useState(getTodayISO);
  const [referenceNumber, setReferenceNumber] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [lineItems, setLineItems] = useState(() => [createEmptyLineItem()]);
  const [validationError, setValidationError] = useState('');
  const [idempotencyKey] = useState(generateIdempotencyKey);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      const name = (c.contact_name || '').toLowerCase();
      const company = (c.company_name || '').toLowerCase();
      const gst = (c.gst_no || '').toLowerCase();
      const email = (c.email || '').toLowerCase();
      return name.includes(q) || company.includes(q) || gst.includes(q) || email.includes(q);
    });
  }, [customers, customerSearch]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.contact_id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const currencyCode = selectedCustomer?.currency_code || 'INR';

  const handleCustomerChange = (customerId) => {
    setSelectedCustomerId(customerId);
    const cust = customers.find((c) => c.contact_id === customerId);
    if (cust) {
      if (cust.place_of_contact) setPlaceOfSupply(cust.place_of_contact);
      if (cust.payment_terms > 0) {
        setDueDate(addDaysISO(invoiceDate, cust.payment_terms));
      }
    }
  };

  const handleInvoiceDateChange = (newDate) => {
    setInvoiceDate(newDate);
    if (selectedCustomer?.payment_terms > 0) {
      setDueDate(addDaysISO(newDate, selectedCustomer.payment_terms));
    }
  };

  const handleItemSelect = (rowId, zohoItemId) => {
    const found = items.find((it) => it.item_id === zohoItemId);
    setLineItems((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        if (!found) {
          return { ...row, item_id: '' };
        }
        return {
          ...row,
          item_id: found.item_id,
          name: found.name || row.name,
          description: found.description || '',
          hsn_or_sac: found.hsn_or_sac || '',
          rate: Number(found.rate) || 0,
          tax_id: found.tax_id || '',
          tax_name: found.tax_name || '',
          tax_percentage: Number(found.tax_percentage) || 0,
        };
      })
    );
  };

  const handleTaxSelect = (rowId, taxId) => {
    const found = taxes.find((t) => t.tax_id === taxId);
    setLineItems((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        if (!found) {
          return { ...row, tax_id: '', tax_name: '', tax_percentage: 0 };
        }
        return {
          ...row,
          tax_id: found.tax_id,
          tax_name: found.tax_name,
          tax_percentage: Number(found.tax_percentage) || 0,
        };
      })
    );
  };

  const updateLineField = (rowId, field, value) => {
    setLineItems((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, [field]: value } : row))
    );
  };

  const addLineItem = () => {
    setLineItems((prev) => [...prev, createEmptyLineItem()]);
  };

  const removeLineItem = (rowId) => {
    setLineItems((prev) => (prev.length > 1 ? prev.filter((r) => r.rowId !== rowId) : prev));
  };

  const totals = useMemo(() => {
    let subTotal = 0;
    let taxTotal = 0;
    for (const row of lineItems) {
      const qty = Number(row.quantity) || 0;
      const rate = Number(row.rate) || 0;
      const lineAmount = qty * rate;
      const lineTax = (lineAmount * (Number(row.tax_percentage) || 0)) / 100;
      subTotal += lineAmount;
      taxTotal += lineTax;
    }
    return {
      subTotal,
      taxTotal,
      grandTotal: subTotal + taxTotal,
    };
  }, [lineItems]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setValidationError('');

    if (!selectedCustomerId) {
      setValidationError('Please select a Zoho Books customer.');
      return;
    }
    if (!invoiceDate) {
      setValidationError('Please select an invoice date.');
      return;
    }

    const validItems = lineItems.map((row) => ({
      item_id: row.item_id || undefined,
      name: row.name.trim(),
      description: row.description.trim() || undefined,
      hsn_or_sac: row.hsn_or_sac.trim() || undefined,
      quantity: Number(row.quantity),
      rate: Number(row.rate),
      tax_id: row.tax_id || undefined,
      tax_name: row.tax_name || undefined,
      tax_percentage: Number(row.tax_percentage) || 0,
    }));

    const hasInvalidLine = validItems.some(
      (it) => (!it.item_id && !it.name) || !Number.isFinite(it.quantity) || it.quantity <= 0 || !Number.isFinite(it.rate) || it.rate < 0
    );

    if (validItems.length === 0 || hasInvalidLine) {
      setValidationError('Each line item needs an item or name, quantity > 0, and rate ≥ 0.');
      return;
    }

    try {
      await onSubmit({
        idempotency_key: idempotencyKey,
        customer_id: selectedCustomerId,
        customer_name: selectedCustomer?.contact_name || '',
        date: invoiceDate,
        due_date: dueDate || undefined,
        reference_number: referenceNumber.trim() || undefined,
        place_of_supply: placeOfSupply.trim() || undefined,
        notes: notes.trim() || undefined,
        terms: terms.trim() || undefined,
        line_items: validItems,
      });
      onClose();
    } catch (err) {
      setValidationError(err.message || 'Failed to create draft invoice');
    }
  };

  return (
    <div className="billing-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="zoho-draft-modal-title">
      <div className="billing-modal-card">
        <div className="billing-modal-header">
          <div>
            <h2 id="zoho-draft-modal-title" className="billing-modal-title">
              New Zoho Books Draft Invoice
            </h2>
            <p className="billing-modal-subtitle">
              Saved strictly as a <strong>Draft</strong> in Zoho Books (1 API call; never auto-sent).
            </p>
          </div>
          <button
            type="button"
            className="billing-modal-close"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="billing-modal-form">
          {validationError && (
            <div className="billing-alert billing-alert-error" role="alert">
              {validationError}
            </div>
          )}

          {/* Customer Selection */}
          <div className="billing-form-section">
            <label htmlFor="zoho-customer-search" className="billing-label">
              Customer *
            </label>
            <input
              id="zoho-customer-search"
              type="text"
              className="billing-input"
              placeholder="Filter cached Zoho customers by name, company, GST, or email..."
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
            />
            <select
              id="zoho-customer-select"
              aria-label="Select Customer"
              className="billing-select"
              value={selectedCustomerId}
              onChange={(e) => handleCustomerChange(e.target.value)}
              required
            >
              <option value="">
                {filteredCustomers.length === 0
                  ? 'No cached customers found — sync Zoho catalog first'
                  : `-- Select Customer (${filteredCustomers.length}) --`}
              </option>
              {filteredCustomers.map((c) => (
                <option key={c.contact_id} value={c.contact_id}>
                  {c.contact_name}
                  {c.company_name && c.company_name !== c.contact_name ? ` (${c.company_name})` : ''}
                  {c.gst_no ? ` · GST: ${c.gst_no}` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Dates & Reference */}
          <div className="billing-form-grid">
            <div className="billing-field">
              <label htmlFor="zoho-invoice-date" className="billing-label">
                Invoice Date *
              </label>
              <input
                id="zoho-invoice-date"
                type="date"
                className="billing-input"
                value={invoiceDate}
                onChange={(e) => handleInvoiceDateChange(e.target.value)}
                required
              />
            </div>

            <div className="billing-field">
              <label htmlFor="zoho-due-date" className="billing-label">
                Due Date
              </label>
              <input
                id="zoho-due-date"
                type="date"
                className="billing-input"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>

            <div className="billing-field">
              <label htmlFor="zoho-reference-num" className="billing-label">
                Reference #
              </label>
              <input
                id="zoho-reference-num"
                type="text"
                className="billing-input"
                placeholder="Optional PO / ref"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
              />
            </div>

            <div className="billing-field">
              <label htmlFor="zoho-place-of-supply" className="billing-label">
                Place of Supply (GST State Code)
              </label>
              <input
                id="zoho-place-of-supply"
                type="text"
                className="billing-input"
                placeholder="e.g. KA, MH, DL (auto-filled)"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
              />
            </div>
          </div>

          {/* Line Items */}
          <div className="billing-form-section">
            <div className="billing-section-bar">
              <span className="billing-label">Line Items *</span>
              <button type="button" className="billing-secondary-btn" onClick={addLineItem}>
                + Add Line
              </button>
            </div>

            <div className="billing-lines-list">
              {lineItems.map((row, idx) => {
                const lineAmount = (Number(row.quantity) || 0) * (Number(row.rate) || 0);
                return (
                  <div key={row.rowId} className="billing-line-card">
                    <div className="billing-line-top">
                      <span className="billing-line-index">Item #{idx + 1}</span>
                      {lineItems.length > 1 && (
                        <button
                          type="button"
                          className="billing-danger-link"
                          onClick={() => removeLineItem(row.rowId)}
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="billing-line-grid">
                      <div className="billing-field billing-field-wide">
                        <label className="billing-sub-label">Zoho Catalog Item</label>
                        <select
                          className="billing-select"
                          value={row.item_id}
                          onChange={(e) => handleItemSelect(row.rowId, e.target.value)}
                          aria-label={`Catalog item for line ${idx + 1}`}
                        >
                          <option value="">-- Custom / Manual Item --</option>
                          {items.map((it) => (
                            <option key={it.item_id} value={it.item_id}>
                              {it.name} ({formatCurrency(it.rate, currencyCode)})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="billing-field billing-field-wide">
                        <label className="billing-sub-label">Item Name *</label>
                        <input
                          type="text"
                          className="billing-input"
                          placeholder="Item or service name"
                          value={row.name}
                          onChange={(e) => updateLineField(row.rowId, 'name', e.target.value)}
                          required
                        />
                      </div>

                      <div className="billing-field">
                        <label className="billing-sub-label">Qty *</label>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          className="billing-input"
                          value={row.quantity}
                          onChange={(e) => updateLineField(row.rowId, 'quantity', e.target.value)}
                          required
                        />
                      </div>

                      <div className="billing-field">
                        <label className="billing-sub-label">Rate *</label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          className="billing-input"
                          value={row.rate}
                          onChange={(e) => updateLineField(row.rowId, 'rate', e.target.value)}
                          required
                        />
                      </div>

                      <div className="billing-field">
                        <label className="billing-sub-label">Tax</label>
                        <select
                          className="billing-select"
                          value={row.tax_id}
                          onChange={(e) => handleTaxSelect(row.rowId, e.target.value)}
                          aria-label={`Tax for line ${idx + 1}`}
                        >
                          <option value="">No Tax (0%)</option>
                          {taxes.map((t) => (
                            <option key={t.tax_id} value={t.tax_id}>
                              {t.tax_name} ({t.tax_percentage}%)
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="billing-field billing-line-amount">
                        <span className="billing-sub-label">Amount</span>
                        <span className="billing-mono-val">
                          {formatCurrency(lineAmount, currencyCode)}
                        </span>
                      </div>
                    </div>

                    <input
                      type="text"
                      className="billing-input billing-line-desc"
                      placeholder="Optional line description"
                      value={row.description}
                      onChange={(e) => updateLineField(row.rowId, 'description', e.target.value)}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Notes & Terms */}
          <div className="billing-form-grid">
            <div className="billing-field">
              <label htmlFor="zoho-notes" className="billing-label">
                Customer Notes
              </label>
              <textarea
                id="zoho-notes"
                rows={2}
                className="billing-textarea"
                placeholder="Notes visible on the invoice"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="billing-field">
              <label htmlFor="zoho-terms" className="billing-label">
                Terms & Conditions
              </label>
              <textarea
                id="zoho-terms"
                rows={2}
                className="billing-textarea"
                placeholder="Optional payment terms"
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
              />
            </div>
          </div>

          {/* Summary & Actions */}
          <div className="billing-modal-footer">
            <div className="billing-totals-summary">
              <div className="billing-total-row">
                <span>Subtotal</span>
                <span className="billing-mono-val">{formatCurrency(totals.subTotal, currencyCode)}</span>
              </div>
              <div className="billing-total-row">
                <span>Estimated Tax</span>
                <span className="billing-mono-val">{formatCurrency(totals.taxTotal, currencyCode)}</span>
              </div>
              <div className="billing-total-row billing-total-grand">
                <span>Estimated Total</span>
                <span className="billing-mono-val">{formatCurrency(totals.grandTotal, currencyCode)}</span>
              </div>
            </div>

            <div className="billing-modal-actions">
              <button
                type="button"
                className="billing-secondary-btn"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </button>
              <button type="submit" className="halo-button" disabled={submitting}>
                {submitting ? 'Saving Draft...' : 'Save Draft in Zoho Books'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default DraftInvoiceModal;
