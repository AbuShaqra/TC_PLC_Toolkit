// Sidecar unit tests for FB_Station and FB_StationDerived: the state machine, the properties and
// the internal members the test mode may touch. Never added to the .plcproj; XAE never compiles them.
SETUP
	VAR
		station : FB_Station;
		derived : FB_StationDerived;
	END_VAR
	station.Reset();
	derived.Reset();
	GVL_Io.bSensorExtended := FALSE;
	GVL_Io.bSensorRetracted := FALSE;
END_SETUP

TEST 'a reset leaves it idle and clears the error'
	station._nErrorId := 42;
	station.Reset();
	ASSERT_EQ(station.ErrorId, 0);
	ASSERT_EQ(station.State, E_StationState.Idle);
END_TEST

TEST 'execute is accepted only while idle'
	ASSERT_TRUE(station.Execute());
	station.Cyclic();
	ASSERT_FALSE(station.Execute());
END_TEST

TEST 'the first cycle starts a commanded station'
	station.Execute();
	station.Cyclic();
	ASSERT_EQ(station.State, E_StationState.Running);
END_TEST

TEST 'an error id moves a running station to error and sets the status'
	station.Execute();
	station.Cyclic();
	station._nErrorId := 7;
	station.Cyclic();
	station.Cyclic();
	ASSERT_EQ(station.State, E_StationState.Error);
	ASSERT_TRUE(station._stStatus.bError);
	ASSERT_EQ(station._stStatus.nErrorId, 7);
END_TEST

TEST 'the state property can be set'
	station.State := E_StationState.Done;
	ASSERT_EQ(station.State, E_StationState.Done);
END_TEST

TEST 'the derived station counts its cycles'
	derived.Cyclic();
	derived.Cyclic();
	ASSERT_EQ(derived._nCycles, 2);
	ASSERT_EQ(derived.State, E_StationState.Idle);
END_TEST
