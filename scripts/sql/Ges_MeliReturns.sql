/* Mercado Libre Returns MVP - ejecutar contra la BD Gestion. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.Ges_MeliAccount', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_MeliAccount (
    Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Ges_MeliAccount PRIMARY KEY,
    AppKey NVARCHAR(40) NULL,
    DisplayName NVARCHAR(120) NULL,
    SellerId NVARCHAR(40) NOT NULL,
    SiteId NVARCHAR(10) NULL,
    Activo BIT NOT NULL CONSTRAINT DF_Ges_MeliAccount_Activo DEFAULT (1),
    AccessTokenEncrypted VARBINARY(MAX) NOT NULL,
    AccessTokenIv VARBINARY(32) NOT NULL,
    AccessTokenTag VARBINARY(32) NOT NULL,
    RefreshTokenEncrypted VARBINARY(MAX) NOT NULL,
    RefreshTokenIv VARBINARY(32) NOT NULL,
    RefreshTokenTag VARBINARY(32) NOT NULL,
    TokenExpiresAt DATETIME2(0) NOT NULL,
    KeyVersion INT NOT NULL CONSTRAINT DF_Ges_MeliAccount_KeyVersion DEFAULT (1),
    LastRefreshAt DATETIME2(0) NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_MeliAccount_CreatedAt DEFAULT (SYSUTCDATETIME()),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_MeliAccount_UpdatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_Ges_MeliAccount_Seller UNIQUE (SellerId)
  );
  EXEC(N'CREATE UNIQUE INDEX UX_Ges_MeliAccount_AppKey ON dbo.Ges_MeliAccount (AppKey) WHERE AppKey IS NOT NULL;');
END;

IF COL_LENGTH(N'dbo.Ges_MeliAccount', N'AppKey') IS NULL
  ALTER TABLE dbo.Ges_MeliAccount ADD AppKey NVARCHAR(40) NULL;
IF COL_LENGTH(N'dbo.Ges_MeliAccount', N'DisplayName') IS NULL
  ALTER TABLE dbo.Ges_MeliAccount ADD DisplayName NVARCHAR(120) NULL;
IF EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.Ges_MeliAccount') AND name=N'UX_Ges_MeliAccount_OneActive')
  DROP INDEX UX_Ges_MeliAccount_OneActive ON dbo.Ges_MeliAccount;

/* La cuenta activa existente es TL Puma; las cuentas legado inactivas quedan ocultas. */
EXEC sys.sp_executesql N'
  IF NOT EXISTS (SELECT 1 FROM dbo.Ges_MeliAccount WHERE AppKey=N''tl-puma'')
  BEGIN
    UPDATE dbo.Ges_MeliAccount SET AppKey=N''tl-puma'', DisplayName=N''TL Puma''
    WHERE Id=(SELECT TOP (1) Id FROM dbo.Ges_MeliAccount WHERE Activo=1 ORDER BY Id DESC);
  END;
  UPDATE dbo.Ges_MeliAccount SET DisplayName=N''TL Puma'' WHERE AppKey=N''tl-puma'' AND DisplayName IS NULL;
  UPDATE dbo.Ges_MeliAccount SET DisplayName=N''Latin Brands'' WHERE AppKey=N''latin-brands'' AND DisplayName IS NULL;
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N''dbo.Ges_MeliAccount'') AND name=N''UX_Ges_MeliAccount_AppKey'')
    CREATE UNIQUE INDEX UX_Ges_MeliAccount_AppKey ON dbo.Ges_MeliAccount (AppKey) WHERE AppKey IS NOT NULL;
';

IF OBJECT_ID(N'dbo.Ges_MeliOAuthState', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_MeliOAuthState (
    Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Ges_MeliOAuthState PRIMARY KEY,
    StateHash CHAR(64) NOT NULL,
    Usuario NVARCHAR(120) NOT NULL,
    AppKey NVARCHAR(40) NOT NULL,
    CodeVerifierEncrypted VARBINARY(MAX) NOT NULL,
    CodeVerifierIv VARBINARY(32) NOT NULL,
    CodeVerifierTag VARBINARY(32) NOT NULL,
    KeyVersion INT NOT NULL CONSTRAINT DF_Ges_MeliOAuthState_KeyVersion DEFAULT (1),
    ExpiresAt DATETIME2(0) NOT NULL,
    ConsumedAt DATETIME2(0) NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_MeliOAuthState_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_Ges_MeliOAuthState_Hash UNIQUE (StateHash)
  );
END;

IF OBJECT_ID(N'dbo.Ges_MeliOAuthState', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH(N'dbo.Ges_MeliOAuthState', N'CodeVerifierEncrypted') IS NULL
    ALTER TABLE dbo.Ges_MeliOAuthState ADD CodeVerifierEncrypted VARBINARY(MAX) NULL;
  IF COL_LENGTH(N'dbo.Ges_MeliOAuthState', N'CodeVerifierIv') IS NULL
    ALTER TABLE dbo.Ges_MeliOAuthState ADD CodeVerifierIv VARBINARY(32) NULL;
  IF COL_LENGTH(N'dbo.Ges_MeliOAuthState', N'CodeVerifierTag') IS NULL
    ALTER TABLE dbo.Ges_MeliOAuthState ADD CodeVerifierTag VARBINARY(32) NULL;
  IF COL_LENGTH(N'dbo.Ges_MeliOAuthState', N'KeyVersion') IS NULL
    ALTER TABLE dbo.Ges_MeliOAuthState ADD KeyVersion INT NULL;
  IF COL_LENGTH(N'dbo.Ges_MeliOAuthState', N'AppKey') IS NULL
    ALTER TABLE dbo.Ges_MeliOAuthState ADD AppKey NVARCHAR(40) NULL;

  EXEC sys.sp_executesql N'
    DELETE FROM dbo.Ges_MeliOAuthState
    WHERE CodeVerifierEncrypted IS NULL OR CodeVerifierIv IS NULL OR CodeVerifierTag IS NULL OR KeyVersion IS NULL OR AppKey IS NULL;

    ALTER TABLE dbo.Ges_MeliOAuthState ALTER COLUMN CodeVerifierEncrypted VARBINARY(MAX) NOT NULL;
    ALTER TABLE dbo.Ges_MeliOAuthState ALTER COLUMN CodeVerifierIv VARBINARY(32) NOT NULL;
    ALTER TABLE dbo.Ges_MeliOAuthState ALTER COLUMN CodeVerifierTag VARBINARY(32) NOT NULL;
    ALTER TABLE dbo.Ges_MeliOAuthState ALTER COLUMN KeyVersion INT NOT NULL;
    ALTER TABLE dbo.Ges_MeliOAuthState ALTER COLUMN AppKey NVARCHAR(40) NOT NULL;
  ';
END;

IF OBJECT_ID(N'dbo.Ges_MeliReturn', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_MeliReturn (
    Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Ges_MeliReturn PRIMARY KEY,
    SellerId NVARCHAR(40) NOT NULL,
    ReturnId NVARCHAR(80) NOT NULL,
    ClaimId NVARCHAR(80) NOT NULL,
    OrderId NVARCHAR(80) NOT NULL,
    ShipmentId NVARCHAR(80) NULL,
    Tracking NVARCHAR(160) NULL,
    TrackingNormalized NVARCHAR(160) NULL,
    ClaimStatus NVARCHAR(80) NULL,
    ReturnStatus NVARCHAR(80) NULL,
    ShipmentStatus NVARCHAR(80) NULL,
    DisplayStatus NVARCHAR(80) NOT NULL,
    Reason NVARCHAR(1000) NULL,
    Destination NVARCHAR(300) NULL,
    ExternalCreatedAt DATETIME2(3) NULL,
    ExternalUpdatedAt DATETIME2(3) NULL,
    DeliveredAt DATETIME2(3) NULL,
    SyncedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_MeliReturn_SyncedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_Ges_MeliReturn_Return UNIQUE (SellerId, ReturnId),
    CONSTRAINT UQ_Ges_MeliReturn_Claim UNIQUE (SellerId, ClaimId)
  );
  CREATE INDEX IX_Ges_MeliReturn_Tracking ON dbo.Ges_MeliReturn (TrackingNormalized);
  CREATE INDEX IX_Ges_MeliReturn_Order ON dbo.Ges_MeliReturn (OrderId);
  CREATE INDEX IX_Ges_MeliReturn_Shipment ON dbo.Ges_MeliReturn (ShipmentId);
  CREATE INDEX IX_Ges_MeliReturn_StatusDate ON dbo.Ges_MeliReturn (DisplayStatus, ExternalUpdatedAt DESC);
END;

IF OBJECT_ID(N'dbo.Ges_MeliReturnItem', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_MeliReturnItem (
    Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Ges_MeliReturnItem PRIMARY KEY,
    ReturnDbId BIGINT NOT NULL,
    ItemId NVARCHAR(80) NOT NULL,
    VariationId NVARCHAR(80) NULL,
    Sku NVARCHAR(160) NULL,
    SkuSource NVARCHAR(30) NOT NULL,
    Title NVARCHAR(500) NOT NULL,
    Variation NVARCHAR(1000) NULL,
    ImageUrl NVARCHAR(1000) NULL,
    SoldQuantity INT NOT NULL,
    ReturnedQuantity INT NULL,
    CONSTRAINT FK_Ges_MeliReturnItem_Return FOREIGN KEY (ReturnDbId) REFERENCES dbo.Ges_MeliReturn(Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_Ges_MeliReturnItem_Return ON dbo.Ges_MeliReturnItem (ReturnDbId);
  CREATE INDEX IX_Ges_MeliReturnItem_Sku ON dbo.Ges_MeliReturnItem (Sku);
END;

IF OBJECT_ID(N'dbo.Ges_MeliReturnStatusHistory', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_MeliReturnStatusHistory (
    Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Ges_MeliReturnStatusHistory PRIMARY KEY,
    ReturnDbId BIGINT NOT NULL,
    Dimension NVARCHAR(30) NOT NULL,
    PreviousValue NVARCHAR(80) NULL,
    NewValue NVARCHAR(80) NULL,
    ExternalAt DATETIME2(3) NULL,
    SyncedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_MeliReturnHistory_SyncedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_Ges_MeliReturnHistory_Return FOREIGN KEY (ReturnDbId) REFERENCES dbo.Ges_MeliReturn(Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_Ges_MeliReturnHistory_ReturnDate ON dbo.Ges_MeliReturnStatusHistory (ReturnDbId, SyncedAt DESC);
END;

IF OBJECT_ID(N'dbo.Ges_MeliSyncRun', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_MeliSyncRun (
    Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Ges_MeliSyncRun PRIMARY KEY,
    AccountId BIGINT NULL,
    Mode NVARCHAR(30) NOT NULL,
    Status NVARCHAR(30) NOT NULL,
    CursorFrom DATETIME2(3) NULL,
    CursorTo DATETIME2(3) NULL,
    RecordsRead INT NOT NULL CONSTRAINT DF_Ges_MeliSyncRun_Read DEFAULT (0),
    RecordsUpdated INT NOT NULL CONSTRAINT DF_Ges_MeliSyncRun_Updated DEFAULT (0),
    RecordsFailed INT NOT NULL CONSTRAINT DF_Ges_MeliSyncRun_Failed DEFAULT (0),
    ErrorDetail NVARCHAR(2000) NULL,
    StartedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_MeliSyncRun_StartedAt DEFAULT (SYSUTCDATETIME()),
    FinishedAt DATETIME2(0) NULL,
    CONSTRAINT FK_Ges_MeliSyncRun_Account FOREIGN KEY (AccountId) REFERENCES dbo.Ges_MeliAccount(Id)
  );
  CREATE INDEX IX_Ges_MeliSyncRun_StartedAt ON dbo.Ges_MeliSyncRun (StartedAt DESC);
END;

IF COL_LENGTH(N'dbo.Ges_MeliSyncRun', N'AccountId') IS NULL
  ALTER TABLE dbo.Ges_MeliSyncRun ADD AccountId BIGINT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'dbo.Ges_MeliSyncRun') AND name=N'FK_Ges_MeliSyncRun_Account')
  EXEC(N'ALTER TABLE dbo.Ges_MeliSyncRun ADD CONSTRAINT FK_Ges_MeliSyncRun_Account FOREIGN KEY (AccountId) REFERENCES dbo.Ges_MeliAccount(Id);');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.Ges_MeliSyncRun') AND name=N'IX_Ges_MeliSyncRun_AccountStartedAt')
  EXEC(N'CREATE INDEX IX_Ges_MeliSyncRun_AccountStartedAt ON dbo.Ges_MeliSyncRun (AccountId, StartedAt DESC);');

IF OBJECT_ID(N'dbo.Ges_MeliSyncCursor', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ges_MeliSyncCursor (
    AccountId BIGINT NOT NULL CONSTRAINT PK_Ges_MeliSyncCursor PRIMARY KEY,
    CursorTo DATETIME2(3) NOT NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Ges_MeliSyncCursor_UpdatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_Ges_MeliSyncCursor_Account FOREIGN KEY (AccountId) REFERENCES dbo.Ges_MeliAccount(Id) ON DELETE CASCADE
  );
END;

/* Conserva el watermark previo como cursor inicial de TL Puma. */
EXEC sys.sp_executesql N'
  INSERT dbo.Ges_MeliSyncCursor (AccountId, CursorTo)
  SELECT a.Id, r.CursorTo
  FROM dbo.Ges_MeliAccount a
  CROSS APPLY (
    SELECT TOP (1) CursorTo FROM dbo.Ges_MeliSyncRun
    WHERE Status IN (N''SUCCESS'', N''PARTIAL'') AND CursorTo IS NOT NULL ORDER BY Id DESC
  ) r
  WHERE a.AppKey=N''tl-puma'' AND NOT EXISTS (SELECT 1 FROM dbo.Ges_MeliSyncCursor c WHERE c.AccountId=a.Id);
';

COMMIT TRANSACTION;
PRINT 'Ges_MeliReturns listo.';
