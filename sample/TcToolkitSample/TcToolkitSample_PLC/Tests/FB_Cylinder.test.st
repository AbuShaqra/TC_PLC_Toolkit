// Sidecar unit tests for FB_Cylinder. The outputs are driven through the project's bound instance in
// GVL_System (its references are wired to GVL_Io by the project's initialization); the sensor image and
// the properties use a local instance. Never added to the .plcproj; TwinCAT and XAE never compile them.
SETUP
	VAR
		cylinder : FB_Cylinder;
	END_VAR
	GVL_Io.bExtendOut := FALSE;
	GVL_Io.bRetractOut := FALSE;
	GVL_Io.bSensorExtended := FALSE;
	GVL_Io.bSensorRetracted := FALSE;
END_SETUP

TEST 'extending drives the extend output'
	GVL_System.fbCylinder.Extend();
	ASSERT_TRUE(GVL_Io.bExtendOut);
	ASSERT_FALSE(GVL_Io.bRetractOut);
END_TEST

TEST 'retracting drives the retract output'
	GVL_System.fbCylinder.Retract();
	ASSERT_FALSE(GVL_Io.bExtendOut);
	ASSERT_TRUE(GVL_Io.bRetractOut);
END_TEST

TEST 'the extended sensor is mirrored in the property'
	GVL_Io.bSensorExtended := TRUE;
	cylinder.Cyclic();
	ASSERT_TRUE(cylinder.bIsExtended);
	ASSERT_FALSE(cylinder.bIsRetracted);
END_TEST

TEST 'the retracted sensor is mirrored in the property'
	GVL_Io.bSensorRetracted := TRUE;
	cylinder.Cyclic();
	ASSERT_FALSE(cylinder.bIsExtended);
	ASSERT_TRUE(cylinder.bIsRetracted);
END_TEST
