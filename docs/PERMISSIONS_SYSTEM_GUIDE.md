# Argos Permission System Guide

## Overview
The Argos permission system is built around a modular architecture that allows granular control over user access and administrative capabilities. Each module operates independently while sharing a common permission framework.

## Module Structure
The system is organized into main modules, each containing its own features:

- **Admin Module (ID: 1)**
  - Permission Manager
  - Account Status
- **Client Module (ID: 2)**
  - Feed Analyzer 
  - Search Terms
- **Monitoring Module (ID: 3)**
  - Session Monitor

## Permission Types

### Access Permission
- Basic level of permission
- Allows users to view and interact with a module's basic features
- Example: In Feed Analyzer, access permission lets users analyze feeds
- In database: `permission_access = 1`

### Admin Permission
- Higher level of permission
- Includes all access permissions plus administrative features
- Must also have access permission to use admin features
- Example: In Feed Analyzer, admin permission enables account name updates
- In database: `permission_admin = 1`

## Database Implementation
The system uses two main tables:

### module Table
```sql
id | name    | slug
---+---------+--------
1  | Admin   | admin
2  | Client  | client
3  | Monitor | monitor
```

### module_user_rel Table
```sql
user_id | module_id | permission_access | permission_admin
--------+-----------+------------------+----------------
11      | 1         | 1                | 1
11      | 2         | 1                | 0
```

This structure means:
- User 11 has both access and admin permissions for Admin module
- User 11 has only access permission for Client module

## Permission Inheritance

### Module Level
- Permissions granted at the module level apply to all features within that module
- When granted access to a module (e.g., Admin module):
  - User can access all basic features (Permission Manager, Account Status)
  - Admin permissions enable administrative features across all sub-features

### Feature Level
Features within modules can have:
- **Regular Features**: Available to all users with module access
- **Admin Features**: Only available to users with module admin permissions

Example from Feed Analyzer:
```typescript
// Regular feature - requires only access permission
const handleBasicSearch = async () => {
  // Basic search functionality
};

// Admin feature - requires admin permission
{hasAdminPermission && (
  <button onClick={handleUpdateName}>
    Update Account Name
  </button>
)}
```

## Permission Checks

### Server-Side
```typescript
// Middleware check for module access
checkModulePermission(moduleId, 'access')

// Middleware check for admin features
checkModulePermission(moduleId, 'admin')
```

### Client-Side
```typescript
const { hasAccess, hasAdmin } = usePermissions();
const hasAdminPermission = hasAdmin(MODULE_ID);

// Usage in components
{hasAccess(MODULE_ID) && (
  <RegularFeature />
)}

{hasAdminPermission && (
  <AdminFeature />
)}
```

## Best Practices

1. **Permission Validation**
   - Always check permissions on both client and server side
   - Never rely solely on UI hiding elements

2. **Feature Implementation**
   - Clearly separate admin features from regular features
   - Use permission checks consistently

3. **Module Independence**
   - Each module should manage its own permissions
   - Keep permission checks close to feature implementation

4. **Permission Management**
   - Use Permission Manager to assign/revoke permissions
   - Maintain clear documentation of admin features

## Example: Complete Permission Flow

1. **User Accesses Module**
   ```typescript
   // Check if user has access
   if (hasAccess(MODULE_ID)) {
     // Show module content
   }
   ```

2. **User Attempts Admin Action**
   ```typescript
   // Client-side check
   if (hasAdmin(MODULE_ID)) {
     // Show admin feature
   }

   // Server-side verification
   router.post('/admin-action', 
     checkModulePermission(MODULE_ID, 'admin'),
     handleAdminAction
   );
   ```

3. **Permission Denied Handling**
   ```typescript
   // Client-side
   if (!hasAccess(MODULE_ID)) {
     return <AccessDenied />;
   }

   // Server-side
   return res.status(403).json({
     success: false,
     error: 'Permission denied'
   });
   ```

## Security Considerations

1. **Always verify permissions server-side**
2. **Never expose sensitive operations through the API**
3. **Maintain audit logs for admin actions**
4. **Regularly review permission assignments**
5. **Implement proper session management**

This permission system provides a flexible and secure way to manage user access while maintaining modularity and scalability of the application.