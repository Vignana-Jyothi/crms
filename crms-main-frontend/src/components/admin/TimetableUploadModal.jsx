import React, { useState, useRef, useEffect } from 'react';
import { Upload, X, FileText, Image as ImageIcon, Check, Loader2, AlertCircle, Edit2, Trash2 } from 'lucide-react';
import { timetableApi } from '../../api/endpoints';
import { DEFAULT_PROGRAM, PROGRAMS } from '../../constants/programs';
import SearchableSelect from '../common/SearchableSelect';
import TimeSelect from '../common/TimeSelect';

export default function TimetableUploadModal({ isOpen, onClose, contextFilters, onSaveSuccess, initialMode = 'upload', departments = [], resources = [], facultyList = [], isInline = false }) {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [error, setError] = useState('');
  const [extractedData, setExtractedData] = useState(initialMode === 'manual' ? [] : null);
  const [isSaving, setIsSaving] = useState(false);
  // On by default: an uploaded timetable is normally the section's whole week, and
  // keeping the classes already stored would show two subjects in every slot.
  const [replaceExisting, setReplaceExisting] = useState(true);

  // Update extractedData if initialMode changes while opening
  React.useEffect(() => {
    if (isOpen) {
      setExtractedData(initialMode === 'manual' ? [] : null);
    }
  }, [isOpen, initialMode]);

  const fileInputRef = useRef(null);

  const onFileSelect = (selectedFile) => {
    setError('');
    if (!selectedFile) return;

    const validTypes = [
      'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/csv',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ];
    const validExt = /\.(csv|docx|xlsx|xlsm|pdf|png|jpe?g|webp)$/i.test(selectedFile.name);
    if (!validTypes.includes(selectedFile.type) && !validExt) {
      setError('Please upload a Word (.docx), PDF, Excel, Image (PNG, JPG) or CSV file.');
      return;
    }

    setFile(selectedFile);
  };

  // Ctrl+V / Cmd+V anywhere in the open upload step drops a clipboard screenshot
  // straight into the picker, so a snipped timetable never has to be saved first.
  useEffect(() => {
    if (!isOpen || extractedData) return undefined;

    const handlePaste = (event) => {
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'));
      if (!imageItem) return;

      const blob = imageItem.getAsFile();
      if (!blob) return;

      event.preventDefault();
      const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      onFileSelect(new File([blob], `pasted-screenshot-${stamp}.${ext}`, { type: blob.type }));
    };

    document.addEventListener('paste', handlePaste);
    return () => document.removeEventListener('paste', handlePaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, extractedData]);

  // Thumbnail for the chosen/pasted image, so a wrong screenshot is caught before extracting.
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) {
      setPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!isOpen) return null;

  const resetState = () => {
    setFile(null);
    setExtractedData(null);
    setError('');
    setIsExtracting(false);
    setIsSaving(false);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleExtract = async () => {
    if (!file) return;
    
    setIsExtracting(true);
    setError('');
    
    const formData = new FormData();
    formData.append('file', file);
    formData.append('departmentId', contextFilters.departmentId || '');
    formData.append('studentYear', contextFilters.studentYear || '');
    formData.append('section', contextFilters.section || '');

    try {
      const data = await timetableApi.extract(formData);
      setExtractedData(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to extract timetable data. Please try again or enter manually.');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleRowChange = (index, field, value) => {
    const newData = [...extractedData];
    newData[index][field] = value;
    setExtractedData(newData);
  };

  const handleRemoveRow = (index) => {
    const newData = [...extractedData];
    newData.splice(index, 1);
    setExtractedData(newData);
  };
  
  const handleAddRow = () => {
    const newRow = {
      id: `manual-${Date.now()}`,
      dayOfWeek: 'Monday',
      startTime: '09:00',
      endTime: '10:00',
      courseName: 'New Subject',
      departmentId: contextFilters.departmentId || null,
      studentYear: contextFilters.studentYear || '',
      section: contextFilters.section || '',
      facultyName: '',
      resourceId: ''
    };
    setExtractedData([...(extractedData || []), newRow]);
  };

  const handleSaveToDatabase = async () => {
    if (!extractedData || extractedData.length === 0) {
       setError("No data to save.");
       return;
    }
    
    setIsSaving(true);
    setError('');
    try {
      await timetableApi.batch(
        extractedData.map(row => ({ ...row, program: row.program || contextFilters.program || DEFAULT_PROGRAM })),
        replaceExisting,
      );
      onSaveSuccess();
      handleClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save timetable to database.');
    } finally {
      setIsSaving(false);
    }
  };

  const content = (
    <div className={isInline ? "bg-white rounded-2xl border border-line shadow-sm w-full flex flex-col overflow-hidden mb-6 animate-in fade-in" : "bg-white rounded-2xl shadow-xl w-full max-w-[95vw] lg:max-w-[90vw] xl:max-w-[1400px] max-h-[95vh] flex flex-col overflow-hidden"}>
      
      {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-line shrink-0">
          <div>
            <h2 className="text-xl font-bold text-navy">
              {initialMode === 'manual' 
                ? 'Manual Bulk Entry'
                : extractedData 
                  ? 'Review Extracted Timetable' 
                  : 'Upload Timetable'
              }
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {initialMode === 'manual'
                ? 'Quickly add multiple classes to the schedule by filling out the table below.'
                : extractedData 
                  ? 'Review and correct the extracted data below before saving to the database.'
                  : 'Upload a Word (.docx), PDF, Excel, CSV or image timetable to auto-extract the classes. A Word or PDF file reads the real table structure, so it is far more accurate than a screenshot.'
              }
            </p>
          </div>
          <button
            onClick={handleClose}
            className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto flex-1 bg-slate-50">
          {error && (
            <div className="mb-6 p-4 bg-red-50 text-red-700 border border-red-100 rounded-xl flex items-start gap-3">
              <AlertCircle size={20} className="shrink-0 mt-0.5" />
              <div className="text-sm">{error}</div>
            </div>
          )}

          {!extractedData ? (
            /* Upload State */
            <div className="flex flex-col items-center justify-center space-y-6 max-w-lg mx-auto py-10">
              
              <div 
                className={`w-full p-10 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center transition-all ${
                  isDragging 
                    ? 'border-primary bg-primary/5 scale-[1.02]' 
                    : file 
                      ? 'border-green-400 bg-green-50' 
                      : 'border-slate-300 bg-white hover:border-primary/50'
                }`}
                onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                    onFileSelect(e.dataTransfer.files[0]);
                  }
                }}
              >
                {file ? (
                  <div className="flex flex-col items-center text-green-600">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt="Pasted timetable preview"
                        className="max-h-40 w-auto rounded-lg border border-green-200 shadow-sm mb-4 bg-white"
                      />
                    ) : (
                      <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-4">
                        <Check size={32} />
                      </div>
                    )}
                    <p className="font-semibold">{file.name}</p>
                    <p className="text-sm text-green-600/70 mt-1">{(file.size / 1024 / 1024).toFixed(2)} MB</p>
                    <button 
                      onClick={() => setFile(null)}
                      className="mt-4 text-xs font-medium text-slate-500 hover:text-red-500 underline"
                    >
                      Remove File
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center text-slate-500">
                    <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-4 text-slate-400">
                      <Upload size={32} />
                    </div>
                    <p className="font-medium text-navy">Drag & Drop your file here</p>
                    <p className="text-sm mt-1">.docx, .pdf, .xlsx, .csv or an image &mdash; or click to browse</p>
                    <p className="text-sm mt-2 flex items-center gap-1.5 text-slate-500">
                      <ImageIcon size={14} />
                      or press <kbd className="px-1.5 py-0.5 bg-slate-100 border border-line rounded text-xs font-sans font-medium text-navy">Ctrl</kbd>
                      +<kbd className="px-1.5 py-0.5 bg-slate-100 border border-line rounded text-xs font-sans font-medium text-navy">V</kbd>
                      to paste a screenshot
                    </p>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-6 px-6 py-2.5 bg-white border border-line shadow-sm rounded-xl text-sm font-medium text-navy hover:bg-slate-50 transition-colors"
                    >
                      Select File
                    </button>
                    <input 
                      type="file" 
                      className="hidden" 
                      ref={fileInputRef}
                      accept=".docx,.pdf,.xlsx,.xlsm,.csv,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp,text/csv"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          onFileSelect(e.target.files[0]);
                        }
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="flex gap-4 w-full">
                <button
                  onClick={handleExtract}
                  disabled={!file || isExtracting}
                  className="flex-1 flex items-center justify-center gap-2 bg-navy text-white py-3 rounded-xl font-medium shadow-md shadow-navy/20 hover:bg-navy-dark disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  {isExtracting ? (
                    <><Loader2 size={18} className="animate-spin" /> Extracting Data...</>
                  ) : (
                    <>Extract Timetable</>
                  )}
                </button>
              </div>
            </div>
          ) : (
            /* Preview State */
            <div className="space-y-4">
              <div className="flex justify-between items-end mb-4 bg-slate-50 p-4 rounded-xl border border-line">
                 <div>
                   <h3 className="font-semibold text-navy mb-3">{initialMode === 'manual' ? 'Classes to Add' : 'Extracted Classes'} ({extractedData.length})</h3>
                   <div className="flex items-center gap-3">
                      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Bulk Apply:</span>
                      <div className="w-32">
                        <SearchableSelect 
                          value=""
                          onChange={(val) => { if(val) setExtractedData(prev => prev.map(r => ({...r, studentYear: val}))) }}
                          placeholder="Year..."
                          options={[{ value: '1', label: '1st Year' }, { value: '2', label: '2nd Year' }, { value: '3', label: '3rd Year' }, { value: '4', label: '4th Year' }]}
                        />
                      </div>
                      <div className="w-48">
                        <SearchableSelect 
                          value=""
                          onChange={(val) => { if(val) setExtractedData(prev => prev.map(r => ({...r, departmentId: parseInt(val)}))) }}
                          placeholder="Department..."
                          options={departments.map(d => ({ value: String(d.departmentId), label: d.branchCode || d.departmentName }))}
                        />
                      </div>
                      <div className="w-32">
                          <input 
                            type="text" 
                            onChange={(e) => setExtractedData(prev => prev.map(r => ({...r, section: e.target.value})))}
                            className="w-full p-2 border border-line rounded-lg bg-white text-sm"
                            placeholder="Section..."
                          />
                      </div>
                   </div>
                 </div>
                 <button 
                    onClick={handleAddRow}
                    className="text-sm text-primary font-medium hover:underline flex items-center gap-1 bg-white px-3 py-1.5 rounded-lg border border-primary/20 shadow-sm"
                 >
                    + Add Row
                 </button>
              </div>
              <div className="bg-white rounded-xl border border-line shadow-sm overflow-x-auto">
                <table className="w-full text-sm text-left whitespace-nowrap min-w-[1200px]">
                  <thead className="bg-slate-50 border-b border-line text-slate-600 font-medium">
                    <tr>
                      <th className="px-3 py-3 w-32">Day</th>
                      <th className="px-3 py-3 w-32">Start Time</th>
                      <th className="px-3 py-3 w-32">End Time</th>
                      <th className="px-3 py-3 w-48">Subject</th>
                      <th className="px-3 py-3 w-32">Year</th>
                      <th className="px-3 py-3 w-32">Dept</th>
                      <th className="px-3 py-3 w-24">Section</th>
                      <th className="px-3 py-3 w-48">Faculty</th>
                      <th className="px-3 py-3 w-48">Classroom</th>
                      <th className="px-3 py-3 w-12"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {extractedData.map((row, index) => (
                      <tr key={row.id || index} className="hover:bg-slate-50/50">
                        <td className="px-3 py-2">
                          <SearchableSelect 
                            value={row.dayOfWeek}
                            onChange={(val) => handleRowChange(index, 'dayOfWeek', val)}
                            options={[
                               { value: 'Monday', label: 'Monday' },
                               { value: 'Tuesday', label: 'Tuesday' },
                               { value: 'Wednesday', label: 'Wednesday' },
                               { value: 'Thursday', label: 'Thursday' },
                               { value: 'Friday', label: 'Friday' },
                               { value: 'Saturday', label: 'Saturday' }
                            ]}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <TimeSelect
                            value={row.startTime}
                            onChange={(val) => handleRowChange(index, 'startTime', val)}
                            className="w-full p-2 border border-line rounded-lg bg-white"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <TimeSelect
                            value={row.endTime}
                            onChange={(val) => handleRowChange(index, 'endTime', val)}
                            className="w-full p-2 border border-line rounded-lg bg-white"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input 
                            type="text" 
                            value={row.courseName || ''}
                            onChange={(e) => handleRowChange(index, 'courseName', e.target.value)}
                            className="w-full p-2 border border-line rounded-lg bg-white placeholder:text-slate-300 min-h-[38px]"
                            placeholder="Subject..."
                          />
                        </td>
                        <td className="px-3 py-2 min-w-[120px]">
                          <SearchableSelect 
                            value={row.studentYear ? String(row.studentYear) : ''}
                            onChange={(val) => handleRowChange(index, 'studentYear', val)}
                            placeholder="Any"
                            options={[
                              { value: '', label: 'Any' },
                              { value: '1', label: '1st Year' },
                              { value: '2', label: '2nd Year' },
                              { value: '3', label: '3rd Year' },
                              { value: '4', label: '4th Year' }
                            ]}
                          />
                        </td>
                        <td className="px-3 py-2 min-w-[150px]">
                          <SearchableSelect 
                            value={row.departmentId ? String(row.departmentId) : ''}
                            onChange={(val) => handleRowChange(index, 'departmentId', val ? parseInt(val) : '')}
                            placeholder="Any"
                            options={[
                              { value: '', label: 'Any' },
                              ...departments.map(d => ({ value: String(d.departmentId), label: d.departmentName }))
                            ]}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input 
                            type="text" 
                            value={row.section || ''}
                            onChange={(e) => handleRowChange(index, 'section', e.target.value)}
                            className="w-full p-2 border border-line rounded-lg bg-white placeholder:text-slate-300 min-h-[38px]"
                            placeholder="Section..."
                          />
                        </td>
                        <td className="px-3 py-2 min-w-[180px]">
                          <SearchableSelect 
                            value={row.facultyName || (row.rawFaculty ? `raw:${row.rawFaculty}` : '')}
                            onChange={(val) => {
                               if (val.startsWith('raw:')) return;
                               handleRowChange(index, 'facultyName', val);
                            }}
                            placeholder="Faculty..."
                            options={[
                              { value: '', label: 'Faculty...' },
                              ...(row.rawFaculty && !facultyList.find(f => f.name === row.facultyName) 
                                ? [{ value: `raw:${row.rawFaculty}`, label: `? ${row.rawFaculty}` }] 
                                : []),
                              ...facultyList.map(f => ({ value: (f.name || f).toString(), label: (f.label || f).toString() }))
                            ]}
                          />
                        </td>
                        <td className="px-3 py-2 min-w-[180px]">
                          <SearchableSelect 
                            value={row.resourceId ? String(row.resourceId) : (row.rawClassroom ? `raw:${row.rawClassroom}` : '')}
                            onChange={(val) => {
                               if (val.startsWith('raw:')) return;
                               // Room ids are strings ("D 421"), never numbers - don't parseInt them.
                               handleRowChange(index, 'resourceId', val || '');
                            }}
                            placeholder="No Room"
                            options={[
                              { value: '', label: 'No Room' },
                              ...(row.rawClassroom && !row.resourceId 
                                ? [{ value: `raw:${row.rawClassroom}`, label: `? ${row.rawClassroom}` }] 
                                : []),
                              ...resources.map(r => ({ value: String(r.resourceId), label: r.resourceName }))
                            ]}
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button 
                            onClick={() => handleRemoveRow(index)}
                            className="p-1.5 text-slate-400 hover:text-red-500 rounded-lg hover:bg-red-50"
                            title="Remove row"
                          >
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {extractedData.length === 0 && (
                      <tr>
                        <td colSpan="10" className="px-4 py-12 text-center text-slate-500">
                           No classes to show. Click "Add Row" above.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {extractedData && (
          <div className="p-4 border-t border-line bg-white flex justify-between items-center shrink-0">
             {initialMode === 'manual' ? (
                <div></div>
             ) : (
               <button
                  onClick={() => setExtractedData(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-navy transition-colors"
                >
                  Back to Upload
                </button>
             )}
              
              <div className="flex items-center gap-5">
                {/* What is about to be written, so a minor timetable is visibly saved as a
                    minor and the replace is visibly scoped to the sections listed. */}
                <div className="text-xs text-slate-500 leading-tight">
                  <div>
                    Saving as{' '}
                    <span className="font-semibold text-navy">
                      {[...new Set(extractedData.map(r => r.program || contextFilters.program || DEFAULT_PROGRAM))]
                        .map(v => PROGRAMS.find(p => p.value === v)?.label || v)
                        .join(', ')}
                    </span>
                  </div>
                  <div>
                    {/* Counted the way the replace actually groups them: programme,
                        department, year and section. Leaving the department out made
                        five sections across three branches read as three. */}
                    {[...new Set(extractedData
                      .filter(r => r.departmentId && r.studentYear && r.section)
                      .map(r => [r.program || contextFilters.program || DEFAULT_PROGRAM,
                                 r.departmentId, r.studentYear, r.section].join('|')))].length}
                    {' '}section(s) · {extractedData.length} rows
                  </div>
                </div>
                <label className="flex items-start gap-2 text-sm text-slate-600 cursor-pointer select-none max-w-xs">
                  <input
                    type="checkbox"
                    checked={replaceExisting}
                    onChange={(e) => setReplaceExisting(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-line text-green-600 focus:ring-green-500"
                  />
                  <span>
                    Replace the current timetable for these sections
                    <span className="block text-xs text-slate-400">
                      Clears the classes already saved for every section below. Untick to add
                      these rows alongside them.
                    </span>
                  </span>
                </label>

                <button
                  onClick={handleSaveToDatabase}
                  disabled={isSaving || extractedData.length === 0}
                  className="flex items-center gap-2 px-6 py-2.5 bg-green-600 text-white rounded-xl text-sm font-medium hover:bg-green-700 disabled:opacity-50 transition-colors shadow-sm shadow-green-600/20 shrink-0"
                >
                  {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                  Save to Database
                </button>
              </div>
          </div>
        )}
      </div>
  );

  if (isInline) {
    return isOpen ? content : null;
  }

  return isOpen ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy/50 backdrop-blur-sm animate-in fade-in duration-200">
       {content}
    </div>
  ) : null;
}
