// apps/server/src/modules/sem/shared/extract-zip-routes.ts
import express, { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { v4 as uuidv4 } from 'uuid';
import AdmZip from 'adm-zip';
import Papa from 'papaparse'; 
import { storageService } from '../../../../services/storageService';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

const router: Router = express.Router();

// Configure temporary directory
const tempDir = path.join(os.tmpdir(), 'argos-zip-extraction');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}


/**
 * Converts a CSV file to a TSV file
 * @param csvFilePath Path to the source CSV file
 * @param originalFileName The original name to use for the new TSV file
 * @returns Path to the newly created TSV file
 */
async function convertCsvToTsv(csvFilePath: string, originalFileName: string): Promise<string> {
  log.info('shared', `Converting CSV to TSV: ${csvFilePath}`);
  const csvData = fs.readFileSync(csvFilePath, 'utf8');
  
  // Parse CSV and unparse as TSV
  const parseResult = Papa.parse(csvData, { skipEmptyLines: true });
  // Set newline to \r\n for broad compatibility, especially with Windows
  const tsvData = Papa.unparse(parseResult.data, { delimiter: '\t', newline: '\r\n' });

  // Create a new file path for the TSV
  const baseName = path.basename(originalFileName, path.extname(originalFileName)); // Use path.extname to remove .csv
  const newTsvFileName = `${baseName}.tsv`;
  const newTsvPath = path.join(tempDir, newTsvFileName);
  
  fs.writeFileSync(newTsvPath, tsvData);
  log.info('shared', `Converted file saved to: ${newTsvPath}`);
  return newTsvPath;
}


/**
 * Extract a file from a ZIP archive
 */
async function extractFromZip(fileName: string): Promise<{
  success: boolean;
  extractedGcsPath: string | null;
  error?: string;
  entryName?: string;
}> {
  const tempZipPath = path.join(tempDir, `${Date.now()}-${uuidv4()}-archive.zip`);
  const isLocalEnv = process.env.NODE_ENV === 'development';
  
  let extractedFilePath: string | undefined; // To ensure cleanup
  let finalExtractedFilePath: string | undefined; // To ensure cleanup

  try {
    log.info('shared', `Extracting ZIP: ${fileName}`);
    
    // Download ZIP from appropriate location
    if (isLocalEnv) {
      const localPath = path.join(process.cwd(), 'uploads', fileName);
      fs.copyFileSync(localPath, tempZipPath);
    } else {
      await storageService.downloadFile(fileName, tempZipPath);
    }
    
    log.info('shared', `ZIP downloaded to ${tempZipPath}. Size: ${fs.statSync(tempZipPath).size} bytes`);
    
    // Open the ZIP file
    const zip = new AdmZip(tempZipPath);
    const entries = zip.getEntries();
    
    log.info('shared', `ZIP contains ${entries.length} entries`);
    
    // Find TSV or CSV files
    const tsvEntry = entries.find(entry => 
      !entry.isDirectory && 
      entry.name.toLowerCase().endsWith('.tsv')
    );
    
    const csvEntry = entries.find(entry => 
      !entry.isDirectory && 
      entry.name.toLowerCase().endsWith('.csv')
    );
    
    const fileEntry = tsvEntry || csvEntry;
    
    if (!fileEntry) {
      throw new Error('No CSV or TSV file found in ZIP archive');
    }
    
    const originalName = fileEntry.name;
    const fileType = originalName.toLowerCase().endsWith('.tsv') ? 'tsv' : 'csv';
    
    // Extract with simple name
    const extractedFileName = `extracted_file.${fileType}`;
    extractedFilePath = path.join(tempDir, extractedFileName);
    
    log.info('shared', `Extracting ${originalName} to: ${extractedFilePath}`);
    
    const entryData = fileEntry.getData();
    fs.writeFileSync(extractedFilePath, entryData);
    
    if (!fs.existsSync(extractedFilePath)) {
      throw new Error('Extracted file not found');
    }
    
    finalExtractedFilePath = extractedFilePath;
    let finalFileType = fileType;
    let finalOriginalName = originalName;

   
    if (fileType === 'csv') {
      log.info('shared', 'CSV file extracted, starting TSV conversion...');
      const newTsvPath = await convertCsvToTsv(extractedFilePath, originalName);
      
      // Update variables to point to the new TSV file
      finalExtractedFilePath = newTsvPath;
      finalFileType = 'tsv';
      finalOriginalName = path.basename(newTsvPath); // e.g., "original.tsv"

      // Clean up the intermediate extracted CSV
      fs.unlinkSync(extractedFilePath);
      log.info('shared', `Cleaned up intermediate CSV: ${extractedFilePath}`);
    }
  
    // Generate filename
    const extractedName = `extracted-${Date.now()}-${uuidv4()}.${finalFileType}`;
    
    if (isLocalEnv) {
      // Copy to uploads folder
      const localUploadsPath = path.join(process.cwd(), 'uploads', extractedName);
      fs.copyFileSync(finalExtractedFilePath, localUploadsPath);
      log.info('shared', `Copied extracted file to local uploads: ${extractedName}`);
    } else {
      // Upload to GCS
      await storageService.uploadFile(finalExtractedFilePath, extractedName);
      log.info('shared', `Uploaded to GCS: ${extractedName}`);
    }
    
    // Clean up temp files
    try {
      fs.unlinkSync(tempZipPath);
      if (finalExtractedFilePath && fs.existsSync(finalExtractedFilePath)) {
        fs.unlinkSync(finalExtractedFilePath);
      }
    } catch (err) {
      log.warn('shared', 'Failed to delete temporary files:', err);
    }
    
    return {
      success: true,
      extractedGcsPath: extractedName,
      entryName: finalOriginalName
    };
  } catch (error) {
    log.error('shared', 'Error extracting from ZIP:', error);
    
    try {
      if (fs.existsSync(tempZipPath)) fs.unlinkSync(tempZipPath);
      if (extractedFilePath && fs.existsSync(extractedFilePath)) fs.unlinkSync(extractedFilePath);
      if (finalExtractedFilePath && fs.existsSync(finalExtractedFilePath)) fs.unlinkSync(finalExtractedFilePath);
    } catch (err) {
      log.warn('shared', 'Failed to delete temp files after error:', err);
    }
    
    return {
      success: false,
      extractedGcsPath: null,
      error: `${error instanceof Error ? error.message : 'Unknown error'}`
    };
  }
}





// ZIP extraction route
router.post(
  '/extract-zip',
  checkModulePermission('product-data', 'access'),
  async (req, res) => {
    // Set long timeout
    req.setTimeout(600000); // 10 minutes
    res.setTimeout(600000); // 10 minutes
    
    try {
      const { fileName } = req.body;
      
      if (!fileName) {
        return res.status(400).json({ 
          success: false, 
          error: 'Filename is required' 
        });
      }
      
      log.info('shared', `Processing ZIP extraction for file: ${fileName}`);
      
      // Check if file exists in GCS
      const isLocalEnv = process.env.NODE_ENV === 'development';
let exists = false;

if (isLocalEnv) {
  const localPath = path.join(process.cwd(), 'uploads', fileName);
  exists = fs.existsSync(localPath);
} else {
  exists = await storageService.fileExists(fileName);
}

if (!exists) {
  return res.status(404).json({ 
    success: false, 
    error: `File not found in ${isLocalEnv ? 'local' : 'GCS'} storage` 
  });
}

      // Perform extraction with longer timeout
      const extractionResult = await extractFromZip(fileName);
      
      if (!extractionResult.success) {
        return res.status(400).json({ 
          success: false, 
          error: extractionResult.error || 'Extraction failed' 
        });
      }
      
      // For large files, use a reasonable default item count
      const totalItems = 20000; // Default for large files
      
      // Return response with extracted file info and explicitly set fileType to TSV or CSV
      // The fileType will be 'tsv' if a conversion happened, as entryName is updated.
      const fileType = extractionResult.entryName?.toLowerCase().endsWith('.tsv') ? 'tsv' : 'csv';
      
      return res.json({
        success: true,
        message: `File extracted successfully from ${extractionResult.entryName}`,
        fileName: extractionResult.entryName || fileName,
        generatedFileName: extractionResult.extractedGcsPath,
        originalFileName: fileName,
        totalItems,
        fileType
      });
    } catch (error) {
      log.error('shared', 'Extraction error:', error);
      
      return res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to extract ZIP file'
      });
    }
  }
);

export const extractZipRoute = router;
