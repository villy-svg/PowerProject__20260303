import React, { useState, useEffect, useCallback, useRef } from 'react';
import '../../verticals/ChargingHubs/HubManagement.css';
import MasterPageHeader from '../layout/MasterPageHeader';
import StatusMsg from '../ui/StatusMsg';
import { BoardViewToggle, DataOperationsDropdown } from '../ui/board-menu';
import { useSmartSearch } from '../../features/smart-search/useSmartSearch';
import { lookupCrudService } from '../../services/core/lookupCrudService';

const buildInitialForm = (fields, item = null) =>
  fields.reduce((acc, field) => {
    const fallback = field.defaultValue !== undefined ? field.defaultValue : '';
    const raw = item ? item[field.name] : undefined;
    acc[field.name] = raw !== undefined && raw !== null ? raw : fallback;
    return acc;
  }, {});

/**
 * LookupCrudBoard — Shared Management Board for simple lookup/config tables
 * (Employee Roles, Departments, Hub Functions, etc.).
 */
const LookupCrudBoard = ({
  table,
  title,
  description,
  entitySingular,
  entityPlural,
  recordType,
  searchPlaceholder,
  codeField,
  codeEmptyLabel = 'NO CODE',
  nameColumnLabel,
  emptyDescription = 'No description provided',
  emptyStateText,
  deleteConfirmText,
  modalTitles,
  fields = [],
  extraColumns = [],
  renderCardBadges,
  renderDataOperations,
  containerClassName = '',
  headerProps = {},
  permissions = {},
  setActiveVertical,
  onShowBottomNav,
}) => {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [formData, setFormData] = useState(() => buildInitialForm(fields));
  const [statusMsg, setStatusMsg] = useState({ type: '', text: '' });
  const [isActionsDropdownOpen, setIsActionsDropdownOpen] = useState(false);
  const [viewMode, setViewMode] = useState('grid');
  const closeTimerRef = useRef(null);

  const { searchQuery, setSearchQuery, filteredRecords } = useSmartSearch(records);

  const fetchRecords = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const data = await lookupCrudService.list(table);
      setRecords(data);
    } catch (err) {
      console.error(`Error fetching ${entityPlural.toLowerCase()}:`, err);
    } finally {
      setLoading(false);
    }
  }, [table, entityPlural]);

  useEffect(() => {
    fetchRecords();
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [fetchRecords]);

  const handleOpenModal = (item = null) => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    setEditingItem(item);
    setFormData(buildInitialForm(fields, item));
    setStatusMsg({ type: '', text: '' });
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    setIsModalOpen(false);
  };

  const handleFieldChange = (field, rawValue) => {
    const nextValue = field.parse ? field.parse(rawValue) : rawValue;
    setFormData((prev) => ({ ...prev, [field.name]: nextValue }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setStatusMsg({ type: '', text: '' });

    const payload = fields.reduce((acc, field) => {
      const val = formData[field.name];
      if (field.type === 'number') {
        const num = Number(val);
        acc[field.name] = Number.isNaN(num) || val === '' ? (field.defaultValue ?? 1) : num;
      } else {
        acc[field.name] = val;
      }
      return acc;
    }, {});

    try {
      await lookupCrudService.save(table, payload, editingItem?.id || null);
      setStatusMsg({
        type: 'success',
        text: `${entitySingular} ${editingItem ? 'updated' : 'created'} successfully!`,
      });
      closeTimerRef.current = setTimeout(() => {
        setIsModalOpen(false);
        fetchRecords(true);
      }, 1000);
    } catch (err) {
      setStatusMsg({ type: 'error', text: `Error: ${err.message}` });
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    const prompt = deleteConfirmText || `Are you sure you want to delete this ${entitySingular.toLowerCase()}?`;
    if (!window.confirm(prompt)) return;

    setLoading(true);
    try {
      await lookupCrudService.remove(table, id);
      await fetchRecords(true);
    } catch (err) {
      alert(`Delete failed: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const gridFields = fields.filter((f) => f.type !== 'textarea');
  const fullWidthFields = fields.filter((f) => f.type === 'textarea');
  const createTitle = modalTitles?.create || `Create New ${entitySingular}`;
  const editTitle = modalTitles?.edit || `Edit ${entitySingular}`;
  const resolvedEmptyText =
    emptyStateText ||
    `No ${entityPlural.toLowerCase()} found. Create your first ${entitySingular.toLowerCase()} to get started!`;

  return (
    <div className={`management-view-container ${containerClassName}`.trim()}>
      <MasterPageHeader
        title={title}
        description={description}
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
        searchRecords={records}
        recordType={recordType || entityPlural}
        searchPlaceholder={searchPlaceholder}
        onSearchQueryChange={setSearchQuery}
        rightActions={
          permissions.canCreate && (
            <button className="halo-button master-action-btn" onClick={() => handleOpenModal()}>
              + New {entitySingular}
            </button>
          )
        }
        canAdd={permissions.canCreate}
        addLabel={`New ${entitySingular}`}
        onAddClick={() => handleOpenModal()}
        {...headerProps}
        expandedLeft={
          <BoardViewToggle
            options={[
              { value: 'grid', label: 'Grid' },
              { value: 'list', label: 'List' },
            ]}
            value={viewMode}
            onChange={setViewMode}
          />
        }
        expandedRight={
          renderDataOperations && (
            <DataOperationsDropdown
              isOpen={isActionsDropdownOpen}
              onToggle={setIsActionsDropdownOpen}
            >
              {renderDataOperations({
                records,
                refresh: () => fetchRecords(true),
                permissions,
              })}
            </DataOperationsDropdown>
          )
        }
      />

      {loading && !isModalOpen && (
        <div className="loading-spinner">Loading {entityPlural}...</div>
      )}

      {viewMode === 'grid' ? (
        <div className="hubs-grid">
          {filteredRecords.map((item) => (
            <div key={item.id} className="hub-card">
              <div className="hub-card-top-row">
                {renderCardBadges ? (
                  <div className="u-flex-center-gap-8">
                    <span className="hub-code-tag">{item[codeField] || codeEmptyLabel}</span>
                    {renderCardBadges(item)}
                  </div>
                ) : (
                  <span className="hub-code-tag">{item[codeField] || codeEmptyLabel}</span>
                )}
                <div className="hub-actions">
                  {permissions.canUpdate && (
                    <button
                      className="edit-btn"
                      onClick={() => handleOpenModal(item)}
                      title={`Edit ${entitySingular}`}
                    >
                      ✎
                    </button>
                  )}
                  {permissions.canDelete && (
                    <button
                      className="delete-btn"
                      onClick={() => handleDelete(item.id)}
                      title={`Delete ${entitySingular}`}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
              <p className="hub-name-small">{item.name}</p>
              <p className="hub-city">{item.description || emptyDescription}</p>
            </div>
          ))}
          {filteredRecords.length === 0 && !loading && (
            <div className="empty-state">
              <p>
                {searchQuery
                  ? `No ${entityPlural.toLowerCase()} match "${searchQuery}".`
                  : resolvedEmptyText}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="hubs-list-view responsive-table-wrapper">
          <table className="management-table">
            <thead>
              <tr>
                <th>{nameColumnLabel || `${entitySingular} Name`}</th>
                <th>Code</th>
                {extraColumns.map((col) => (
                  <th key={col.header}>{col.header}</th>
                ))}
                <th>Description</th>
                <th className="u-text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecords.map((item) => (
                <tr key={item.id}>
                  <td className="name-cell">{item.name}</td>
                  <td>
                    <code className="code-font">{item[codeField] || '—'}</code>
                  </td>
                  {extraColumns.map((col) => (
                    <td key={col.header}>{col.render(item)}</td>
                  ))}
                  <td className="u-opacity-70 u-text-sm">{item.description || '—'}</td>
                  <td className="u-text-right">
                    <div className="table-actions">
                      {permissions.canUpdate && (
                        <button
                          className="icon-btn edit"
                          onClick={() => handleOpenModal(item)}
                          title="Edit"
                        >
                          ✎
                        </button>
                      )}
                      {permissions.canDelete && (
                        <button
                          className="icon-btn delete"
                          onClick={() => handleDelete(item.id)}
                          title="Delete"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {isModalOpen && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal-content hub-modal" onClick={(e) => e.stopPropagation()}>
            <header className="modal-header">
              <h2>{editingItem ? editTitle : createTitle}</h2>
              <button className="close-modal" onClick={handleCloseModal}>&times;</button>
            </header>

            <form onSubmit={handleSubmit} className="vertical-task-form">
              <div className="modal-content-area">
                <div className="form-row-grid">
                  {gridFields.map((field) => (
                    <div key={field.name} className="form-group">
                      <label htmlFor={`lookup-field-${field.name}`}>{field.label}</label>
                      <div className="form-input-container">
                        <input
                          id={`lookup-field-${field.name}`}
                          type={field.type || 'text'}
                          min={field.min}
                          max={field.max}
                          value={formData[field.name] ?? ''}
                          onChange={(e) => handleFieldChange(field, e.target.value)}
                          placeholder={field.placeholder}
                          required={field.required}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {fullWidthFields.map((field) => (
                  <div key={field.name} className="form-group">
                    <label htmlFor={`lookup-field-${field.name}`}>{field.label}</label>
                    <div className="form-input-container">
                      <textarea
                        id={`lookup-field-${field.name}`}
                        value={formData[field.name] ?? ''}
                        onChange={(e) => handleFieldChange(field, e.target.value)}
                        placeholder={field.placeholder}
                        rows={field.rows || 4}
                        required={field.required}
                      />
                    </div>
                  </div>
                ))}

                <StatusMsg msg={statusMsg} />
              </div>

              <div className="sys-modal-footer">
                <button
                  type="button"
                  className="sys-btn-ghost sys-footer-cancel"
                  onClick={handleCloseModal}
                >
                  Cancel
                </button>
                <button type="submit" className="halo-button" disabled={loading}>
                  {loading ? 'Saving...' : (editingItem ? 'Update' : 'Create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default LookupCrudBoard;
