// apps/server/src/modules/admin/moduleManager/routes.ts
import express, { Router } from 'express';
import { checkModulePermission } from '../modulePermissions/middleware';
import { moduleService } from '../../../services/moduleService';
import { moduleManagerService } from './service';
import argosPool from '../../../config/database';
import { log } from '../../../utils/log';

const router: Router = express.Router();

// Get all modules 
router.get('/modules', async (req, res) => {
  try {
    const modules = await moduleService.getAllModules();
    res.json({
      success: true,
      data: modules
    });
  } catch (error) {
    log.error('moduleManager', 'Error fetching modules:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch modules'
    });
  }
});

// Get module by ID or slug
router.get('/modules/:idOrSlug', checkModulePermission('admin', 'access'), async (req, res) => {
  try {
    const idOrSlug = req.params.idOrSlug as string;
    let module;

    // Check if idOrSlug is a number or a string
    if (/^\d+$/.test(idOrSlug)) {
      module = await moduleService.getModuleById(parseInt(idOrSlug));
    } else {
      module = await moduleService.getModuleBySlug(idOrSlug);
    }

    if (!module) {
      return res.status(404).json({
        success: false,
        error: 'Module not found'
      });
    }

    res.json({
      success: true,
      data: module
    });
  } catch (error) {
    log.error('moduleManager', 'Error fetching module:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch module'
    });
  }
  return;
});

// Create a new module
router.post('/modules', checkModulePermission('admin', 'admin'), async (req, res) => {
  try {
    const { name, slug } = req.body;

    // Validate required fields
    if (!name || !slug) {
      return res.status(400).json({
        success: false,
        error: 'Name and slug are required'
      });
    }

    // Check if slug is already in use
    const existingModule = await moduleService.getModuleBySlug(slug);
    if (existingModule) {
      return res.status(409).json({
        success: false,
        error: 'A module with this slug already exists'
      });
    }

    try {
      // Create the module using the updated service that also creates permission entries
      const newModule = await moduleManagerService.createModule({ name, slug });

      // Refresh the module service cache
      await moduleService.refresh();

      res.status(201).json({
        success: true,
        data: newModule
      });
    } catch (error) {
      throw error;
    }
  } catch (error) {
    log.error('moduleManager', 'Error creating module:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create module'
    });
  }
  return;
});

// Update an existing module
router.put('/modules/:id', checkModulePermission('admin', 'admin'), async (req, res) => {
  try {
    const id = req.params.id as string;
    const { name, slug } = req.body;

    // Validate required fields
    if (!name || !slug) {
      return res.status(400).json({
        success: false,
        error: 'Name and slug are required'
      });
    }

    // Check if the module exists
    const existingModule = await moduleService.getModuleById(parseInt(id));
    if (!existingModule) {
      return res.status(404).json({
        success: false,
        error: 'Module not found'
      });
    }

    // Check if the slug is already in use by another module
    const moduleWithSlug = await moduleService.getModuleBySlug(slug);
    if (moduleWithSlug && moduleWithSlug.id !== parseInt(id)) {
      return res.status(409).json({
        success: false,
        error: 'A different module with this slug already exists'
      });
    }

    // Update the module
    await moduleManagerService.updateModule(parseInt(id), { name, slug });
    
    // Refresh the module service cache
    await moduleService.refresh();

    res.json({
      success: true,
      data: {
        id: parseInt(id),
        name,
        slug
      }
    });

  } catch (error) {
    log.error('moduleManager', 'Error updating module:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update module'
    });
  }
  return;
});

// Delete a module
router.delete('/modules/:id', checkModulePermission('admin', 'admin'), async (req, res) => {
  try {
    const id = req.params.id as string;
    
    // Check if the module exists
    const existingModule = await moduleService.getModuleById(parseInt(id));
    if (!existingModule) {
      return res.status(404).json({
        success: false,
        error: 'Module not found'
      });
    }

    // Delete the module and its permissions
    const deletedBy = req.user?.id ? Number(req.user.id) : null;
    await moduleManagerService.deleteModule(parseInt(id), deletedBy);

    // Refresh the module service cache
    await moduleService.refresh();

    res.json({
      success: true,
      message: `Module "${existingModule.name}" successfully deleted`
    });
  } catch (error) {
    log.error('moduleManager', 'Error deleting module:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete module'
    });
  }
  return;
});

export const moduleManagerRoutes = router;