-- Auth del dashboard: usuarios, roles y permisos (BD Gestion).
-- Ejecutar en SQL Server contra la base configurada en SQL_DATABASE.

IF OBJECT_ID('dbo.Ges_DashRolPermiso', 'U') IS NULL
  AND OBJECT_ID('dbo.Ges_DashRol', 'U') IS NULL
BEGIN
  PRINT 'Creando catalogo de auth del dashboard...';
END;

IF OBJECT_ID('dbo.Ges_DashRol', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_DashRol (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    Codigo NVARCHAR(40) NOT NULL,
    Nombre NVARCHAR(120) NOT NULL,
    CONSTRAINT UQ_Ges_DashRol_Codigo UNIQUE (Codigo)
  );
END;

IF OBJECT_ID('dbo.Ges_DashPermiso', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_DashPermiso (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    Codigo NVARCHAR(80) NOT NULL,
    Nombre NVARCHAR(160) NOT NULL,
    CONSTRAINT UQ_Ges_DashPermiso_Codigo UNIQUE (Codigo)
  );
END;

IF OBJECT_ID('dbo.Ges_DashUsuario', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_DashUsuario (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    Username NVARCHAR(120) NOT NULL,
    PasswordHash NVARCHAR(200) NOT NULL,
    Activo BIT NOT NULL CONSTRAINT DF_Ges_DashUsuario_Activo DEFAULT (1),
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_DashUsuario_CreatedAt DEFAULT (SYSUTCDATETIME()),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_DashUsuario_UpdatedAt DEFAULT (SYSUTCDATETIME())
  );

  CREATE UNIQUE INDEX UX_Ges_DashUsuario_Username
    ON dbo.Ges_DashUsuario (Username);
END;

IF OBJECT_ID('dbo.Ges_DashUsuarioRol', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_DashUsuarioRol (
    UsuarioId INT NOT NULL,
    RolId INT NOT NULL,
    CONSTRAINT PK_Ges_DashUsuarioRol PRIMARY KEY (UsuarioId, RolId),
    CONSTRAINT FK_Ges_DashUsuarioRol_Usuario FOREIGN KEY (UsuarioId) REFERENCES dbo.Ges_DashUsuario (Id),
    CONSTRAINT FK_Ges_DashUsuarioRol_Rol FOREIGN KEY (RolId) REFERENCES dbo.Ges_DashRol (Id)
  );
END;

IF OBJECT_ID('dbo.Ges_DashRolPermiso', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_DashRolPermiso (
    RolId INT NOT NULL,
    PermisoId INT NOT NULL,
    CONSTRAINT PK_Ges_DashRolPermiso PRIMARY KEY (RolId, PermisoId),
    CONSTRAINT FK_Ges_DashRolPermiso_Rol FOREIGN KEY (RolId) REFERENCES dbo.Ges_DashRol (Id),
    CONSTRAINT FK_Ges_DashRolPermiso_Permiso FOREIGN KEY (PermisoId) REFERENCES dbo.Ges_DashPermiso (Id)
  );
END;

IF OBJECT_ID('dbo.Ges_DashUsuarioPermiso', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_DashUsuarioPermiso (
    UsuarioId INT NOT NULL,
    PermisoId INT NOT NULL,
    CONSTRAINT PK_Ges_DashUsuarioPermiso PRIMARY KEY (UsuarioId, PermisoId),
    CONSTRAINT FK_Ges_DashUsuarioPermiso_Usuario FOREIGN KEY (UsuarioId) REFERENCES dbo.Ges_DashUsuario (Id),
    CONSTRAINT FK_Ges_DashUsuarioPermiso_Permiso FOREIGN KEY (PermisoId) REFERENCES dbo.Ges_DashPermiso (Id)
  );
END;
GO

MERGE dbo.Ges_DashRol AS target
USING (VALUES
  (N'ADMIN', N'Administrador'),
  (N'HERMES', N'Operador HERMES')
) AS source (Codigo, Nombre)
ON target.Codigo = source.Codigo
WHEN NOT MATCHED THEN
  INSERT (Codigo, Nombre) VALUES (source.Codigo, source.Nombre);

MERGE dbo.Ges_DashPermiso AS target
USING (VALUES
  (N'menu.inicio', N'Menu Inicio'),
  (N'menu.ventas', N'Menu Ventas'),
  (N'menu.hermes', N'Menu Integraciones HERMES'),
  (N'menu.meli_returns', N'Menu Devoluciones Mercado Libre'),
  (N'menu.transferencias', N'Menu Transferencias'),
  (N'menu.advanced', N'Menu Avanzado'),
  (N'hermes.operate', N'Operar HERMES (sync, reintentos, status)'),
  (N'meli.manage_connection', N'Administrar conexion OAuth Mercado Libre')
) AS source (Codigo, Nombre)
ON target.Codigo = source.Codigo
WHEN NOT MATCHED THEN
  INSERT (Codigo, Nombre) VALUES (source.Codigo, source.Nombre);

INSERT INTO dbo.Ges_DashRolPermiso (RolId, PermisoId)
SELECT r.Id, p.Id
FROM dbo.Ges_DashRol r
CROSS JOIN dbo.Ges_DashPermiso p
WHERE r.Codigo = N'ADMIN'
  AND NOT EXISTS (
    SELECT 1
    FROM dbo.Ges_DashRolPermiso rp
    WHERE rp.RolId = r.Id
      AND rp.PermisoId = p.Id
  );

INSERT INTO dbo.Ges_DashRolPermiso (RolId, PermisoId)
SELECT r.Id, p.Id
FROM dbo.Ges_DashRol r
INNER JOIN dbo.Ges_DashPermiso p ON p.Codigo IN (N'menu.hermes', N'hermes.operate')
WHERE r.Codigo = N'HERMES'
  AND NOT EXISTS (
    SELECT 1
    FROM dbo.Ges_DashRolPermiso rp
    WHERE rp.RolId = r.Id
      AND rp.PermisoId = p.Id
  );

PRINT 'Ges_DashAuth listo. Crear usuarios con: node scripts/seed-dashboard-auth.cjs';
