CREATE Proc [dbo].[Ges_ConsumeAPI_Dyn_CostoTest]
									(
										 @Cod_Empresa	Uniqueidentifier
										,@Accion		Int = 0
										,@Estilo_Color	Varchar(300) = null
									)
As
Begin

	SET TEXTSIZE -1
	Set Nocount on

	DECLARE @Object			INT  
	DECLARE @hResult		INT  
	
	DECLARE @RequestText	VARCHAR(8000)
	DECLARE @ResponseText	varchar(8000)
	DECLARE @statusU		VARCHAR(50)
	DECLARE @xml			XML

	/* Para Solicitar Token para Empresa
	------------------------------------ */
	DECLARE @Url				VARCHAR(MAX) = 'https://businesscentral.foldererp.com/auth'
	DECLARE @UserName			VARCHAR(100) = 'theline@thelinegroup.cl'
	Declare @Password			VARCHAR(50) = 'T43l1n3.2023'
	Declare @Token				nVARCHAR(4000) = ''
	Declare @Id_EmpresaDYM		uniqueidentifier

	Declare @salida				nVarchar(4000)
	Declare @vSalida			Varbinary(max)
	Declare @result				int
	Declare @FechaIni			Varchar(21) = '2025-01-01T00:00:00Z'
	Declare @FechaFin			Varchar(21) = '2023-08-05T23:59:59Z'
	Declare @Empresa			Varchar(100) 

	Select 
		@Empresa = Descripcion
	from Ges_Empresas Emp
	where Emp.Cod_Empresa = @Cod_Empresa

	Set @FechaIni = Replace(Convert( varchar(21) ,  Getdate()-2  , 120 ),' ','T') + 'Z'
	Set @FechaFin = Replace(Convert( varchar(21) ,  Getdate()+1  , 120 ),' ','T') + 'Z'

	--https://businesscentral.foldererp.com/auth?UserName=theline@thelinegroup.cl&Password=T43l1n3.2023

	/* Para seleccionar una Empresa con la cual trabajar
	---------------------------------------------------- */
	DECLARE @Url_Emp		VARCHAR(MAX) = 'https://businesscentral.foldererp.com/auth/company'
	Declare @Token_Emp		nVARCHAR(4000) = ''
	Declare @Nombre_Emp		VARCHAR(4000) = ''

	/* Para Consultar Items
	----------------------- */
	DECLARE @Url_Items		nVARCHAR(4000) = 'https://businesscentral.foldererp.com/api/items'
	Declare @Body			varchar(8000) = 'UserName=theline@thelinegroup.cl&Password=T43l1n3.2023'

	/* Para Consultar Atributos
	--------------------------- */
	DECLARE @Url_Atributos	nVARCHAR(4000) = 'https://businesscentral.foldererp.com/bc/odata/Company(<empresa>)/itemWithAttributes?$filter=No_ eq <estilo>'

	/* Para Consultar Variantes
	--------------------------- */
	DECLARE @Url_Variantes	nVARCHAR(4000) = 'https://businesscentral.foldererp.com/bc/odata/Company(<empresa>)/ItemIdentifiers?$filter=Item_No eq <estilo>'

	/* Para Consultar Categorias
	---------------------------- */
	--DECLARE @Url_Categorias	nVARCHAR(4000) = 'https://businesscentral.foldererp.com/bc/odata/Company(<empresa>)/itemCategories?$filter=Code eq <code>'
	DECLARE @Url_Categorias	nVARCHAR(4000) = 'https://businesscentral.foldererp.com/bc/odata/Company(<empresa>)/itemCategories'

	/* Ficha producto OData: trae Last_Direct_Cost (Último costo directo)
	------------------------------------------------------------------- */
	DECLARE @Url_FichaProducto	nVARCHAR(4000) = 'https://businesscentral.foldererp.com/bc/odata/Company(<empresa>)/Ficha_producto_Excel?$filter=No eq <estilo>&$top=1'

	Declare @Contador		int = 0
	Declare @Total			int = 0


	/* Ontiene Token y Empresas
	--------------------------- */
	Exec @statusU = Dbo.Ges_ConsumeAPI @Url , 'post' , @body , @salida out , @vSalida out , '' ,'application/x-www-form-urlencoded' , '*/*' , ''

	If @statusU = 200 Begin

		Set @xml			= ''
		Set @Token			= ''
		Set @body			= ''

		Set @xml = Cast(@vSalida as varchar(max))

		SELECT  
			 @Token			= x.Rec.value('Token[1]'		, 'nvarchar(4000)')
			,@Nombre_Emp	= Comp.Rec.value('Name[1]'		, 'varchar(4000)')
			,@Id_EmpresaDYM	= Comp.Rec.value('ID[1]'		, 'uniqueidentifier')			
		FROM @xml.nodes('Datos/Array')				as x(Rec)
		Cross Apply x.Rec.nodes('Companies')	as Comp(Rec)
		inner join Ges_Empresas Emp on Emp.Id_Dynamics = Comp.Rec.value('ID[1]'	, 'uniqueidentifier')
		Where Emp.Cod_Empresa = @Cod_Empresa

		Set @Token = 'Bearer ' + @Token
		Set @body  = 'CompanyId=' + Convert( varchar(50) , @Id_EmpresaDYM )

		--Select 1 , @xml , 'Token' = @Token , 'Id Empresa' = @Id_EmpresaDYM , 'body' = @body

		Exec @statusU = Dbo.Ges_ConsumeAPI @Url_Emp , 'POST' , @body , @salida out , @vSalida out , @Token ,'application/x-www-form-urlencoded' , '*/*' 
			

		If @statusU = 200 Begin

			Set @xml = Cast(@vSalida as varchar(max))

			Set @Token			= ''
			Set @Body			= ''
			Set @Token_Emp		= ''
			Set @ResponseText	= ''

			SELECT   
				  @Token_Emp	= x.Rec.value('Token[1]'	, 'nvarchar(4000)')				 
			FROM @xml.nodes('Datos/Array')				as x(Rec)

			Set @Token_Emp	= 'Bearer ' + @Token_Emp
			
			--Set @Url_Items += '?$filter=number eq ''BQ5448-100-4.5y'''
			--Set @Url_Items += '?$filter=(lastModifiedDateTime ge ''20230101'' and lastModifiedDateTime le ''20230607'')'
			--Set @Url_Items += '?$filter=number eq ''BQ5448-100-4.5y'''
			--Set @Url_Items += '?$filter=number eq ''BQ5448-100'''
			--Set @Url_Items += '?$filter=number eq ''DH3158-100'''

			If @Estilo_Color is not null Begin
				Set @Url_Items += '?$filter=number eq '	+ QUOTENAME( @Estilo_Color , CHAR(39) )
			End Else Begin
				Set @Url_Items += '?$filter=(lastModifiedDateTime ge ' + @FechaIni + ' and lastModifiedDateTime le ' + @FechaFin + ' and itemCategoryCode ne '''')'
			End

			--Set @Url_Items += '&$expand=itemVariants'
			--Select 2 , @xml , 'Respuesta' = @ResponseText , 'Token Emp' = @Token_Emp , @Url_Items

			Exec @result = Dbo.Ges_ConsumeAPI @Url_Items , 'GET' , '' , @salida out , @vSalida out , @Token_Emp ,'' , '*/*' 

			If @result = 200  Begin

				SELECT @xml		= ''
				SELECT @Token	= ''

				Set @xml = Cast(@vSalida as varchar(max))

				--Select @xml

				SELECT  
					  id								= x.Rec.value('id[1]'				, 'varchar(8000)')
					 ,Estilo_Color						= x.Rec.value('number[1]'				, 'varchar(8000)')
					 ,Descripcion						= x.Rec.value('displayName[1]'				, 'varchar(8000)')
					 ,Descripcion2						= x.Rec.value('displayName2[1]'				, 'varchar(8000)')
					 ,Type								= x.Rec.value('type[1]'				, 'varchar(8000)')
					 ,itemCategoryId					= x.Rec.value('itemCategoryId[1]'				, 'varchar(8000)')
					 ,itemCategoryCode					= x.Rec.value('itemCategoryCode[1]'				, 'varchar(300)')
					 ,blocked							= x.Rec.value('blocked[1]'				, 'varchar(8000)')
					 ,gtin								= x.Rec.value('gtin[1]'				, 'varchar(8000)')
					 ,inventory							= x.Rec.value('inventory[1]'				, 'varchar(8000)')
					 ,unitPrice							= x.Rec.value('unitPrice[1]'				, 'varchar(8000)')
					 ,priceIncludesTax					= x.Rec.value('priceIncludesTax[1]'				, 'varchar(8000)')
					 ,unitCost							= x.Rec.value('unitCost[1]'				, 'varchar(8000)')
					 ,taxGroupId						= x.Rec.value('taxGroupId[1]'				, 'varchar(8000)')
					 ,taxGroupCode						= x.Rec.value('taxGroupCode[1]'				, 'varchar(8000)')
					 ,baseUnitOfMeasureId				= x.Rec.value('baseUnitOfMeasureId[1]'				, 'varchar(8000)')
					 ,baseUnitOfMeasureCode				= x.Rec.value('baseUnitOfMeasureCode[1]'				, 'varchar(8000)')
					 ,generalProductPostingGroupId		= x.Rec.value('generalProductPostingGroupId[1]'				, 'varchar(8000)')
					 ,generalProductPostingGroupCode	= x.Rec.value('generalProductPostingGroupCode[1]'				, 'varchar(8000)')
					 ,inventoryPostingGroupId			= x.Rec.value('inventoryPostingGroupId[1]'				, 'varchar(8000)')
					 ,inventoryPostingGroupCode			= x.Rec.value('inventoryPostingGroupCode[1]'				, 'varchar(8000)')
					 ,lastModifiedDateTime				= x.Rec.value('lastModifiedDateTime[1]'				, 'datetime')
					 -----------------------------------------------------------------------------
					 --,itemNumber						= Talla.Rec.value('itemNumber[1]'		, 'varchar(100)')
					 --,code							= Talla.Rec.value('code[1]'				, 'varchar(100)')
					 -----------------------------------------------------------------------------
					 ,GPC								= Convert( Varchar(300) , '' )
					 ,SUB_GPC							= Convert( Varchar(300) , '' )
					 ,CATEGORY							= Convert( Varchar(300) , '' )
					 ,SUB_CATEGORY						= Convert( Varchar(300) , '' )
					 ,SUB_SUB_CATEGORY					= Convert( Varchar(300) , '' )
				Into #Productos
				FROM @xml.nodes('Datos/Array')				as x(Rec)

				/* Reemplaza unitCost (Costo unitario / promedio FIFO)
				   por Last_Direct_Cost (Último costo directo)
				---------------------------------------------------- */
				Alter Table #Productos Add unitCost_Original varchar(8000) Null, lastDirectCost varchar(8000) Null
				Update #Productos Set unitCost_Original = unitCost

				Declare @EstiloFicha		Varchar(300)
				Declare @Url_Ficha			nVarchar(4000)
				Declare @LastDirect			Varchar(8000)

				Declare curFicha Cursor Local Fast_Forward For
					Select Estilo_Color From #Productos
				Open curFicha
				Fetch Next From curFicha Into @EstiloFicha
				While @@FETCH_STATUS = 0 Begin
					Set @Url_Ficha = Replace( Replace( @Url_FichaProducto , '<empresa>' , QUOTENAME( @Nombre_Emp , Char(39) ) ) , '<estilo>' , QUOTENAME( @EstiloFicha , Char(39) ) )
					Exec @result = Dbo.Ges_ConsumeAPI @Url_Ficha , 'GET' , '' , @salida out , @vSalida out , @Token_Emp ,'' , '*/*'
					If @result = 200 Begin
						Set @xml = Cast(@vSalida as varchar(max))
						Set @LastDirect = ''
						Select Top 1
							@LastDirect = Coalesce(
								 Nullif( Rtrim( x.Rec.value('Last_Direct_Cost[1]' , 'varchar(50)') ) , '' )
								,Nullif( Rtrim( x.Rec.value('lastDirectCost[1]' , 'varchar(50)') ) , '' )
							)
						From @xml.nodes('Datos/Array') as x(Rec)

						If Isnull( @LastDirect , '' ) <> '' Begin
							Update #Productos
							Set lastDirectCost	= @LastDirect
							   ,unitCost		= @LastDirect
							Where Estilo_Color = @EstiloFicha
						End
					End
					Fetch Next From curFicha Into @EstiloFicha
				End
				Close curFicha
				Deallocate curFicha

				/* Preview: no sincroniza. Devuelve costo original vs último costo directo */
				If @Accion = -1 Begin
					Select
						 Estilo_Color
						,Descripcion
						,unitCost_Original
						,lastDirectCost
						,unitCost
						,unitPrice
						,itemCategoryCode
					From #Productos
					Return
				End

				/* Prueba de actualización: solo ListaCosto, ignora el skip por Fecha_Dynamics */
				If @Accion = 3 Begin
					Declare @FilasCosto int = 0
					Update Est
					Set ListaCosto = Convert( int , Round( Convert( float , Isnull( Nullif( p.lastDirectCost , '' ) , p.unitCost ) ) , 0 ) )
					From Ges_Prd_EstiloColor Est
					Inner Join #Productos p
						On p.Estilo_Color = Est.Estilo_Color
					Set @FilasCosto = @@ROWCOUNT

					Select
						 Resultado			= 'ListaCosto actualizado'
						,Filas				= @FilasCosto
						,p.Estilo_Color
						,p.Descripcion
						,p.unitCost_Original
						,p.lastDirectCost
						,p.unitCost
						,Est.ListaCosto
						,Est.Costo
					From #Productos p
					Inner Join Ges_Prd_EstiloColor Est
						On Est.Estilo_Color = p.Estilo_Color
					Return
				End

				/* Elimino Estilos Ya cargados
				------------------------------ */
				if @Accion = 0 Begin
					Delete Pro
					From #Productos Pro
					inner Join Ges_Prd_EstiloColor Est With(NoLock) 
							on	Est.Estilo_Color	= Pro.Estilo_Color 
							And Est.Fecha_Dynamics	= Pro.lastModifiedDateTime
				End
								
				/* Busca Todas las Categorias
				----------------------------- */
				Set @Url_Categorias = Replace( @Url_Categorias , '<empresa>' , QUOTENAME( @Nombre_Emp , Char(39) ) )

				Exec @result = Dbo.Ges_ConsumeAPI @Url_Categorias , 'GET' , '' , @salida out , @vSalida out , @Token_Emp ,'' , '*/*' 

				If @result = 200 Begin

					Set @xml = ''
					Set @xml = Cast(@vSalida as varchar(max))

					SELECT   
						 Code			= x.Rec.value('Code[1]'			, 'varchar(300)')
						,Description	= x.Rec.value('Description[1]'	, 'varchar(300)')
					Into #Categorias
					FROM @xml.nodes('Datos/Array')				as x(Rec)				   			
				
					Select
						 @Contador	= 1
						,@Total		= Count(*)
					From #Productos
					--where itemCategoryCode is not nu				
				
					Declare @GPC				Varchar(300)
					Declare @SUB_GPC			Varchar(300)
					Declare @CATEGORY			Varchar(300)
					Declare @SUB_CATEGORY		Varchar(300)
					Declare @SUB_SUB_CATEGORY	Varchar(300)
					Declare @Activo				int
					Declare @Url_Temporal		nVarchar(4000)

					

					While @Contador <= @Total Begin

						Set @Url_Temporal = ''
						Set @Url_Temporal = Replace( @Url_Atributos , '<empresa>' , QUOTENAME( @Nombre_Emp , Char(39) ) )

						Set Rowcount @Contador 

						Select 
							 @Estilo_Color		= Prd.Estilo_Color

							,@GPC				= Substring( Prd.itemCategoryCode , 1 , 2 )
							,@SUB_GPC			= Substring( Prd.itemCategoryCode , 3 , 2 )
							,@CATEGORY			= Substring( Prd.itemCategoryCode , 5 , 2 )
							,@SUB_CATEGORY		= Substring( Prd.itemCategoryCode , 7 , 2 )
							,@SUB_SUB_CATEGORY	= Substring( Prd.itemCategoryCode , 9 , 3 )
							,@Activo			= (Case when Prd.blocked = 'true' Then 1 else 0 end)							
						from #Productos Prd
						Set Rowcount 0

						--select * from #Productos
						--select @GPC , @SUB_GPC , @CATEGORY , @SUB_CATEGORY , @SUB_SUB_CATEGORY

						Set @Url_Temporal		= Replace( @Url_Temporal , '<estilo>' , QUOTENAME( @Estilo_Color  , Char(39) ) )

						--Select @Url_Temporal , @Estilo_Color

						/* Consulto Informacion de Atributos
						------------------------------------ */
						Exec @result = Dbo.Ges_ConsumeAPI @Url_Temporal , 'GET' , '' , @salida out , @vSalida out , @Token_Emp ,'' , '*/*' 

						If @result = 200 Begin
						
							Set @xml = ''
							Set @xml = Cast(@vSalida as varchar(max))

							--select @xml

							SELECT   
								  No_								= x.Rec.value('No_[1]'						, 'varchar(300)')
								 ,Item_Attribute_ID					= x.Rec.value('Item_Attribute_ID[1]'		, 'int')
								 ,Item_Attribute_Value_ID			= x.Rec.value('Item_Attribute_Value_ID[1]'	, 'int')
								 ,Name								= x.Rec.value('Name[1]'						, 'varchar(300)')
								 ,Value								= x.Rec.value('Value[1]'					, 'varchar(300)')
							Into #Atributos
							FROM @xml.nodes('Datos/Array')				as x(Rec)
						
							Set @Url_Temporal = Replace( @Url_Variantes , '<empresa>' , QUOTENAME( @Nombre_Emp , Char(39) ) )
							Set @Url_Temporal = Replace( @Url_Temporal , '<estilo>' , QUOTENAME( @Estilo_Color , Char(39) ) )
						
							--Select 12, @Url_Temporal , @Nombre_Emp

							/* Consulto Informacion de Variantes
							------------------------------------ */
							Exec @result = Dbo.Ges_ConsumeAPI @Url_Temporal , 'GET' , '' , @salida out , @vSalida out , @Token_Emp ,'' , '*/*' 

							If @result = 200 Begin
							
								Set @xml = ''
								Set @xml = Cast(@vSalida as varchar(max))
								--select @xml
								SELECT   
										 Code					= x.Rec.value('Code[1]'					, 'varchar(300)')
										,Item_No				= x.Rec.value('Item_No[1]'				, 'varchar(300)')
										,Variant_Code			= x.Rec.value('Variant_Code[1]'			, 'varchar(300)')
										,Unit_of_Measure_Code	= x.Rec.value('Unit_of_Measure_Code[1]'	, 'varchar(300)')
								Into #Variantes
								FROM @xml.nodes('Datos/Array')				as x(Rec)

								--select * from #Variantes
							
								/* Consulta las Categorias
								-------------------------- */
								Update Prd
								Set 
									 Prd.GPC				= GPC.Description
									,Prd.SUB_GPC			= SUB_GPC.Description
									,Prd.CATEGORY			= CATEGORY.Description
									,Prd.SUB_CATEGORY		= SUB_CATEGORY.Description
									,Prd.SUB_SUB_CATEGORY	= SUB_SUB_CATEGORY.Description
								FROM #Productos Prd
								inner join #Categorias GPC				on GPC.Code					= @GPC
								inner join #Categorias SUB_GPC			on SUB_GPC.Code				= @GPC + @SUB_GPC
								inner join #Categorias CATEGORY			on CATEGORY.Code			= @GPC + @SUB_GPC + @CATEGORY
								inner join #Categorias SUB_CATEGORY		on SUB_CATEGORY.Code		= @GPC + @SUB_GPC + @CATEGORY + @SUB_CATEGORY
								inner join #Categorias SUB_SUB_CATEGORY	on SUB_SUB_CATEGORY.Code	= @GPC + @SUB_GPC + @CATEGORY + @SUB_CATEGORY + @SUB_SUB_CATEGORY
					
								--select * from #Productos				
								--select * from #Categorias				

								/* Proceso de Actualizacion de Producto
								--------------------------------------- */
								Declare @Producto		xml
								Declare @Atributos		xml
								Declare @Variantes		xml								

								Set @Producto = (
												Select  * from #Productos p
												where p.Estilo_Color = @Estilo_Color
												for xml PATH
												)

								Set @Atributos = (
												Select  * From #Atributos
												for xml PATH
													)

								Set @Variantes = (
												Select  * From #Variantes
												for xml PATH
												)								

								--Select @Producto , @Atributos , @Variantes
								
								If @Accion = 1 Begin
									Select  * From #Variantes 
									Select  * From #Productos 
									Select  * From #Atributos 
									select  * from #Categorias
									Select '0'
									Return
								End

								If  Exists( Select  * From #Variantes )
								and Exists( Select  * From #Atributos ) 
								and Exists( Select  * From #Productos p Where	Isnull(p.GPC,'') <> ''
																			and Isnull(p.SUB_GPC			,'') <> ''
																			and Isnull(p.CATEGORY			,'') <> ''
																			and Isnull(p.SUB_CATEGORY		,'') <> ''
																			and Isnull(p.SUB_SUB_CATEGORY	,'') <> ''
																			and p.Estilo_Color	= @Estilo_Color
								) Begin

									/* Sincronizacion de datos Dynamics --> ERP
									------------------------------------------- */
									
									Exec @result = Dbo.Ges_Sincroniza_Producto @Producto , @Atributos , @Variantes , @Empresa
									--Exec @result =  Ges_Sincroniza_Producto @Producto , @Atributos , @Variantes

									if @result = 200 Begin

										Select 'OK' , 'Sincronizacion correcta para estilo: ' + @Estilo_Color

									End Else Begin

										Select 'Error 11' , 'No fue posible realizar la Sincronizacion del Estilo: ' + @Estilo_Color

									End								

								End Else Begin

									If Not Exists( Select  * From #Productos p Where	Isnull(p.GPC,'') <> ''
																			and Isnull(p.SUB_GPC			,'') <> ''
																			and Isnull(p.CATEGORY			,'') <> ''
																			and Isnull(p.SUB_CATEGORY		,'') <> ''
																			and Isnull(p.SUB_SUB_CATEGORY	,'') <> ''
																			and p.Estilo_Color	= @Estilo_Color
													) Begin

										Select 'Error 201' , 'Producto sin Categorias: ' + @Estilo_Color
										Insert into Ges_LogCargaDynamics
										Select
											 NEWID()
											,GETDATE()
											,'Productos'
											,(SElect ERROR = 'Producto sin Categorias : ' + @Estilo_Color  for xml raw)
											,@Estilo_Color
											,'ERROR'
											,'Producto sin Categorias : ' + @Estilo_Color +
											 'Falta(n) Categoria(s) : ' + 
												(Select  Top 1
													(Case When Isnull(p.GPC				,'-1') = '-1' Then 'GPC, ' else '' end) + 
													(Case When Isnull(p.SUB_GPC			,'-1') = '-1' Then 'SUB_GPC, ' else '' end) + 
													(Case When Isnull(p.CATEGORY		,'-1') = '-1' Then 'CATEGORY, ' else '' end) + 
													(Case When Isnull(p.SUB_CATEGORY	,'-1') = '-1' Then 'SUB_CATEGORY, ' else '' end) + 
													(Case When Isnull(p.SUB_SUB_CATEGORY,'-1') = '-1' Then 'SUB_SUB_CATEGORY' else '' end) 
												From #Productos p 
												Where p.Estilo_Color	= @Estilo_Color)
											,@Empresa
											,@Producto
											,@Atributos
											,@Variantes
									End

									if Not Exists( Select  * From #Variantes ) Begin
										Select 'Error 20' , 'Producto sin Variantes: ' + @Estilo_Color
										Insert into Ges_LogCargaDynamics
										Select
											 NEWID()
											,GETDATE()
											,'Productos'
											,(SElect ERROR = 'Producto sin Variantes : ' + @Estilo_Color  for xml raw)
											,@Estilo_Color
											,'ERROR'
											,'Producto sin Variantes: ' + @Estilo_Color
											,@Empresa
											,@Producto
											,@Atributos
											,@Variantes
									End

									If Not Exists( Select  * From #Atributos ) Begin
										Select 'Error 20' , 'Producto sin Atributos : ' + @Estilo_Color
										Insert into Ges_LogCargaDynamics
										Select
											 NEWID()
											,GETDATE()
											,'Productos'
											,(SElect ERROR = 'Producto sin Atributos : ' + @Estilo_Color  for xml raw)
											,@Estilo_Color
											,'ERROR'
											,'Producto sin Atributos: ' + @Estilo_Color
											,@Empresa
											,@Producto
											,@Atributos
											,@Variantes
									End									

								End

							End Else Begin
							
								Select 'Error 5' , @salida						

							End

						End Else Begin

							Select 'Error 4' , @salida

						End

						IF OBJECT_ID('tempdb..#Atributos') is not null Begin
							Drop Table #Atributos
						End

						IF OBJECT_ID('tempdb..#Variantes') is not null Begin
							Drop Table #Variantes
						End

						Set @Contador += 1

					End

				End Else Begin

					Select 'Error 21' , @salida

				End		

			End Else Begin

				Select 'Error 3' , @salida

			End

		End Else Begin

			Select 'Error 2' , @salida

		End

	End Else Begin

		Select 'Error 1' , @salida

	End

	Set Nocount off

End