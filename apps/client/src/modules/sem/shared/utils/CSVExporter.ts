// apps/client/src/modules/sem/feed-quality-check/utils/CSVExporter.ts
import type { ErrorResult, SearchTerm } from '@argos/types';

export class CSVExporter {






  public static exportSearchTerms(terms: SearchTerm[]): string {
    const header = ['Search Term', 'Pattern', 'Products Count', 'Monthly Searches'];
    const rows = [
      this.formatRow(header),
      ...terms.map(term => 
        this.formatRow([
          term.searchTerm,
          term.pattern,
          term.matchingProducts.length.toString(),
          term.keywordMetrics?.avgMonthlySearches?.toString() || '0'
        ])
      )
    ];
  
    return rows.join('\n');
  }




  private static readonly DEFAULT_OPTIONS = {
    delimiter: ',',
    encoding: 'utf-8'
  };

  private static escapeCSVField(field: string | number): string {
    if (typeof field === 'number') return field.toString();
    const value = field?.toString() || '';
    const needsEscaping = /[",\n\r]/.test(value) || value.includes(this.DEFAULT_OPTIONS.delimiter);
    return needsEscaping ? `"${value.replace(/"/g, '""')}"` : value;
  }

  
  private static formatRow(row: (string | number)[]): string {
    return row.map(field => this.escapeCSVField(field)).join(this.DEFAULT_OPTIONS.delimiter);
  }

  static exportErrors(errors: ErrorResult[]): string {
    const header = ['Product ID', 'Error Type', 'Details', 'Affected Field', 'Value'];
    const rows = [
      this.formatRow(header),
      ...errors.map(error => 
        this.formatRow([
          error.id,
          error.errorType,
          error.details,
          error.affectedField,
          error.value
        ])
      )
    ];

    return rows.join('\n');
  }

  static exportSummaryReport(
    fileName: string,
    totalProducts: number,
    errorCounts: { [key: string]: number },
    errors: ErrorResult[]
  ): string {
    const summary = [
      'Feed Analysis Summary',
      `File Name: ${this.escapeCSVField(fileName)}`,
      `Total Products: ${totalProducts}`,
      `Total Errors: ${Object.values(errorCounts).reduce((a, b) => a + b, 0)}`,
      '',
      'Error Counts:',
      ...Object.entries(errorCounts).map(([type, count]) => 
        `${this.escapeCSVField(type)}: ${count}`
      ),
      '',
      'Detailed Errors:'
    ];

    return `${summary.join('\n')}\n${this.exportErrors(errors)}`;
  }

 /**
   * Export headless CSV (errors only, no summary)
   */
 static exportErrorsOnly(errors: ErrorResult[]): string {
  return this.exportErrors(errors);
}

  /**
   * Download CSV file
   */
  static downloadCSV(csvContent: string, filename: string): void {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }









}