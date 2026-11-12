/* Rollback completo del MVP. Ejecutar solo si se decide retirar el módulo y sus datos. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.Ges_MeliReturnStatusHistory', N'U') IS NOT NULL DROP TABLE dbo.Ges_MeliReturnStatusHistory;
IF OBJECT_ID(N'dbo.Ges_MeliReturnItem', N'U') IS NOT NULL DROP TABLE dbo.Ges_MeliReturnItem;
IF OBJECT_ID(N'dbo.Ges_MeliReturn', N'U') IS NOT NULL DROP TABLE dbo.Ges_MeliReturn;
IF OBJECT_ID(N'dbo.Ges_MeliSyncCursor', N'U') IS NOT NULL DROP TABLE dbo.Ges_MeliSyncCursor;
IF OBJECT_ID(N'dbo.Ges_MeliSyncRun', N'U') IS NOT NULL DROP TABLE dbo.Ges_MeliSyncRun;
IF OBJECT_ID(N'dbo.Ges_MeliOAuthState', N'U') IS NOT NULL DROP TABLE dbo.Ges_MeliOAuthState;
IF OBJECT_ID(N'dbo.Ges_MeliAccount', N'U') IS NOT NULL DROP TABLE dbo.Ges_MeliAccount;

COMMIT TRANSACTION;
PRINT 'Rollback Ges_MeliReturns completado.';
